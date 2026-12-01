import { MapPin, Navigation } from "lucide-react";
import { linkAbrirMaps, linkComoLlegar } from "@/lib/maps";

interface Props {
  nombre?: string | null;
  direccion?: string | null;
  ciudad?: string | null;
  linkMaps?: string | null;
  className?: string;
}

/** "Abrir en Maps" + "Cómo llegar". No pinta nada si no hay con qué ubicar el lugar. */
export default function BotonesMaps({ className = "", ...lugar }: Props) {
  const abrir = linkAbrirMaps(lugar);
  const llegar = linkComoLlegar(lugar);
  if (!abrir && !llegar) return null;
  const cls =
    "inline-flex items-center gap-1.5 rounded-lg border border-[#2a2a2a] bg-[#141414] px-2.5 py-1.5 text-xs text-gray-300 hover:border-[#B3985B] hover:text-white transition-colors";
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {abrir && (
        <a href={abrir} target="_blank" rel="noopener noreferrer" className={cls}>
          <MapPin strokeWidth={1.75} className="w-3.5 h-3.5 text-[#B3985B]" /> Abrir en Maps
        </a>
      )}
      {llegar && (
        <a href={llegar} target="_blank" rel="noopener noreferrer" className={cls}>
          <Navigation strokeWidth={1.75} className="w-3.5 h-3.5 text-[#B3985B]" /> Cómo llegar
        </a>
      )}
    </div>
  );
}
