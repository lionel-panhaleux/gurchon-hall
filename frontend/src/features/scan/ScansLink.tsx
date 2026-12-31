import { ScanIcon } from "@phosphor-icons/react";
import { Link } from "../../app/Link";
import { plural } from "../../labels";
import { BetaTag } from "./BetaTag";
import { useScans } from "./useScans";
import "./scans.css";

/** Dans la Collection, l'entrée vers le scan et les cartes qui attendent une validation. */
export function ScansLink() {
  const scans = useScans();
  const count = scans?.length ?? 0;
  return (
    <Link to={{ name: "stock", inventory: "scans" }} className="scans-link" data-testid="scans-link">
      <ScanIcon size={20} aria-hidden="true" />
      <span>{count > 0 ? `${plural(count, "carte scannée", "cartes scannées")} à confirmer` : "Scanner des cartes"}</span>
      <BetaTag />
    </Link>
  );
}
