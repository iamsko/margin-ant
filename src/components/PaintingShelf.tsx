import { PAINTINGS, paintingPreview, type Painting } from "../lib/paintings";

interface Props {
  /** The painting now on the cover, or null. */
  chosen: string | null;
  onChoose: (painting: Painting) => void;
}

/** One row of paintings. A click puts that painting on the cover. */
export function PaintingShelf({ chosen, onChoose }: Props) {
  return (
    <div className="painting-shelf" role="group" aria-label="Paintings">
      {PAINTINGS.map((painting) => (
        <button
          key={painting.id}
          type="button"
          aria-label={`${painting.title}, ${painting.artist}`}
          title={`${painting.title}\n${painting.artist}`}
          aria-pressed={chosen === painting.id}
          onClick={() => onChoose(painting)}
          data-testid={`painting-${painting.id}`}
        >
          <img src={paintingPreview(painting)} alt="" draggable={false} />
        </button>
      ))}
    </div>
  );
}
