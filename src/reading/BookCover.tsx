import { useState } from "react";
import { bookFileUrl, type Book } from "./books";

export function BookCover({ book }: { book: Book }) {
  const [loaded, setLoaded] = useState("");
  const [missing, setMissing] = useState("");
  const mark = Array.from(book.title.trim() || book.fileName).filter(char => /[\p{L}\p{N}]/u.test(char))[0] || "¶";
  const tone = Array.from(book.title).reduce((sum, char) => sum + char.codePointAt(0)!, 0) % 5;
  return <span aria-hidden="true" className="shelf-cover" data-tone={tone} data-has-art={loaded === book.id || undefined}>
    <span className="shelf-cover-letter">{mark.toLocaleUpperCase()}</span>
    <span className="shelf-cover-rule" />
    {book.format === "epub" && missing !== book.id && <img key={book.id} alt="" loading="lazy" decoding="async"
      className="shelf-cover-image" src={bookFileUrl(book.id) + "?cover=1"} crossOrigin="anonymous"
      onLoad={() => setLoaded(book.id)} onError={() => setMissing(book.id)} />}
  </span>;
}
