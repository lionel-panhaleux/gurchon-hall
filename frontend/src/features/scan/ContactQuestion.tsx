import { useId, useRef } from "react";
import { Sheet, SheetHeader } from "../../components/Sheet";

/**
 * Rien de la lecture n'était juste : peut-on recontacter la personne ? Posée photo
 * par photo ; fermer la question ramène à la correction, sans rien envoyer.
 */
export function ContactQuestion({ onAnswer, onClose }: { onAnswer: (contact: boolean) => void; onClose: () => void }) {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  return (
    <Sheet titleId={titleId} titleRef={titleRef} onClose={onClose} variant="pushed" data-testid="scan-contact">
      <SheetHeader title="Peut-on vous recontacter ?" titleId={titleId} titleRef={titleRef} onClose={onClose} />
      <p>
        La carte, la langue et l'extension étaient toutes à corriger. Cette photo part à l'étude, et une précision de
        votre part pourrait aider à comprendre l'erreur.
      </p>
      <p>
        Avec votre accord, votre nom d'utilisateur et votre adresse e-mail seront joints à cette photo, pour elle
        seulement.
      </p>
      <div className="scan-contact__actions">
        <button type="button" className="btn btn-secondary" onClick={() => onAnswer(false)} data-testid="scan-contact-no">
          Envoyer sans mon compte
        </button>
        <button type="button" className="btn btn-primary" onClick={() => onAnswer(true)} data-testid="scan-contact-yes">
          Joindre mon compte
        </button>
      </div>
    </Sheet>
  );
}
