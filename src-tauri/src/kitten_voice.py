"""CPU audiobook worker. Synthesizes WAV audio in memory over a clean JSON-lines pipe."""
import base64
import ctypes
import io
import json
import os
import re
import sys
import wave
from pathlib import Path

# Preserve original stdout fd exclusively for JSON protocol messages and redirect
# C-level fd 1 -> stderr BEFORE importing C extensions (numpy, onnxruntime, espeakng).
_proto_fd = os.dup(1)
try:
    os.dup2(2, 1)
except OSError:
    pass
_proto_out = os.fdopen(_proto_fd, "w", encoding="utf8", buffering=1)

import numpy as np  # noqa: E402
import onnxruntime as ort  # noqa: E402
import espeakng_loader  # noqa: E402

ROOT = Path(os.environ.get("FOLIO_VOICE_ROOT") or Path(__file__).resolve().parent)


def read_json(name):
    return json.loads((ROOT / name).read_text(encoding="utf8"))


def emit(payload):
    _proto_out.write(json.dumps(payload, ensure_ascii=True) + "\n")
    _proto_out.flush()


def clean_exception_message(exc):
    text = str(exc).strip()
    if text:
        last_line = text.splitlines()[-1].strip()
        if last_line:
            return last_line[:200]
    return exc.__class__.__name__


class Reader:
    def __init__(self):
        self.config = read_json("config.json")
        self.vocab = read_json("vocab.json")
        self.lexicon = read_json("lexicon.json")
        self.names = self.config["voices"]["en"]
        self.styles = np.load(ROOT / "voices.npz", allow_pickle=False)
        options = ort.SessionOptions()
        options.log_severity_level = 3
        options.intra_op_num_threads = min(2, os.cpu_count() or 1)
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(
            str(ROOT / "english.onnx"),
            options,
            providers=["CPUExecutionProvider"],
        )
        self.espeak = ctypes.CDLL(espeakng_loader.get_library_path())
        data = Path(espeakng_loader.get_data_path()).parent
        if (
            self.espeak.espeak_Initialize(2, 0, os.fsencode(data), 0x8000) <= 0
            or self.espeak.espeak_SetVoiceByName(b"en-us") != 0
        ):
            raise RuntimeError("English pronunciation data is missing")
        self.espeak.espeak_TextToPhonemes.argtypes = [
            ctypes.POINTER(ctypes.c_char_p),
            ctypes.c_int,
            ctypes.c_int,
        ]
        self.espeak.espeak_TextToPhonemes.restype = ctypes.c_char_p

    def pronounce(self, token):
        word = self.lexicon.get(token.lower().replace("’", "'"))
        if isinstance(word, str) and word:
            return word
        if not any(c.isalnum() for c in token):
            return token
        data = ctypes.c_char_p(token.encode("utf8"))
        parts = []
        while data.value:
            ipa = self.espeak.espeak_TextToPhonemes(ctypes.byref(data), 1, 2)
            if ipa:
                parts.append(ipa.decode("utf8"))
        word = " ".join(parts)
        for old, new in [
            ("eɪ", "A"),
            ("aɪ", "I"),
            ("ɔɪ", "Y"),
            ("aʊ", "W"),
            ("oʊ", "O"),
            ("dʒ", "ʤ"),
            ("tʃ", "ʧ"),
            ("ɚ", "əɹ"),
            ("ɝ", "ɜɹ"),
            ("ɾ", "T"),
            ("ː", ""),
        ]:
            word = word.replace(old, new)
        return word

    def render(self, text, speaker, speed):
        speaker_idx = int(speaker)
        if speaker_idx < 0 or speaker_idx >= len(self.names):
            raise ValueError("Selected narrator is unavailable")
        clamped_speed = max(0.25, min(4.0, float(speed)))
        sample_rate = int(self.config.get("sample_rate", 24000))

        style = self.styles[self.names[speaker_idx]["key"]]
        words = re.findall(r"[\w]+(?:[’'][\w]+)*|[^\w\s]|\s+", str(text))
        phones = "".join(self.pronounce(t) for t in words)
        chunks = []
        while len(phones) > 340:
            cut = phones.rfind(" ", 0, 340)
            if cut <= 0:
                cut = 340
            chunks.append(phones[:cut])
            phones = phones[cut:].lstrip()
        if phones:
            chunks.append(phones)

        buf = io.BytesIO()
        wrote_frames = False
        with wave.open(buf, "wb") as out:
            out.setparams((1, 2, sample_rate, 0, "NONE", ""))
            for part in chunks:
                vocab_tokens = [self.vocab[c] for c in part if c in self.vocab]
                if not vocab_tokens:
                    continue
                ids = [0] + vocab_tokens + [10, 0]
                wav, durations = self.session.run(
                    None,
                    {
                        "input_ids": np.asarray([ids], np.int64),
                        "style": np.asarray(
                            style[min(len(style) - 1, len(ids) - 1)][None], np.float32
                        ),
                        "speed": np.asarray([clamped_speed], np.float32),
                    },
                )
                samples = np.clip(wav.reshape(-1), -1, 1)
                if not len(samples) or not np.isfinite(samples).all():
                    raise ValueError("Invalid voice output")
                frames = durations.reshape(-1)
                tail = max(0, int(frames[-1]) - 1) * max(
                    1, round(len(samples) / max(1, int(frames.sum())))
                )
                if 0 < tail < len(samples) - 120:
                    samples = samples[:-tail]
                fade = min(120, len(samples) // 8)
                if fade:
                    samples[:fade] *= np.linspace(0, 1, fade)
                    samples[-fade:] *= np.linspace(1, 0, fade)
                out.writeframes((samples * 32767).astype("<i2").tobytes())
                wrote_frames = True
            if not wrote_frames:
                silence = np.zeros(max(1, int(sample_rate * 0.08)), dtype="<i2")
                out.writeframes(silence.tobytes())
        return buf.getvalue()


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "1.0"
    reader = Reader()
    if mode == "check":
        wav_bytes = reader.render("She opened the book and began to read.", 0, 1.0)
        (ROOT / "preview.wav").write_bytes(wav_bytes)
        emit({"ok": True})
        return

    try:
        default_speed = float(mode)
    except ValueError:
        default_speed = 1.0

    sys.stdin.reconfigure(encoding="utf8")
    for line in sys.stdin:
        stripped = line.strip()
        if not stripped:
            continue
        req_id = None
        try:
            req = json.loads(stripped)
            req_id = req.get("id")
            wav_bytes = reader.render(
                req.get("text", ""),
                req.get("speaker_id", 0),
                req.get("speed", default_speed),
            )
            resp = {
                "ok": True,
                "wav_b64": base64.b64encode(wav_bytes).decode("ascii"),
            }
            if req_id is not None:
                resp["id"] = req_id
            emit(resp)
        except Exception as exc:
            resp = {"ok": False, "error": clean_exception_message(exc)}
            if req_id is not None:
                resp["id"] = req_id
            emit(resp)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.stderr.write(clean_exception_message(exc) + "\n")
        sys.stderr.flush()
        sys.exit(1)
