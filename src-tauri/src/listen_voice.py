"""Voice typing worker. Reads pieces of speech from a JSON-lines pipe and answers with the words. Nothing leaves the computer."""
import base64
import json
import os
import sys
from array import array

# Only the answers may go to the real output; anything a library prints goes to the error stream.
_out = os.fdopen(os.dup(1), "w", encoding="utf8", buffering=1)
os.dup2(2, 1)
sys.path.insert(0, sys.argv[1])

import transcribe_cpp  # noqa: E402

transcribe_cpp.set_log_callback(lambda *_: None)


def emit(value):
    _out.write(json.dumps(value) + "\n")
    _out.flush()


def sound(text):
    pcm = array("h")
    pcm.frombytes(base64.b64decode(text))
    return array("f", (v / 32768 for v in pcm))


def main():
    # The processor, not the graphics chip: that one is a little faster on average but now and then stalls for seconds.
    processor = next(d for d in transcribe_cpp.backends() if d.device_type == "cpu")
    with transcribe_cpp.Model(sys.argv[2], device=processor) as model, model.session() as session:
        # The first run is the slowest. Let it be over before anyone speaks.
        session.run(array("f", bytes(4 * 16000)))
        emit({"id": 0, "ok": True, "text": ""})
        for line in sys.stdin:
            ask = {}
            try:
                ask = json.loads(line)
                emit({"id": ask["id"], "ok": True, "text": session.run(sound(ask["pcm"])).text.strip()})
            except Exception as error:  # noqa: BLE001 - one bad piece must not end the session
                emit({"id": ask.get("id", -1), "ok": False, "error": str(error)[:200]})


if __name__ == "__main__":
    main()
