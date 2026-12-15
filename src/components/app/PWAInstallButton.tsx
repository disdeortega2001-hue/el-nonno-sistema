import { useEffect, useState } from "react";
import { Download, ExternalLink, Laptop, Share, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePWAInstall } from "@/lib/usePWAInstall";

export function PWAInstallButton({
  variant = "outline",
  size = "sm",
  compact = false,
  label = "Instalar app",
}: {
  variant?: "outline" | "soft" | "ghost" | "accent";
  size?: "sm" | "default";
  compact?: boolean;
  label?: string;
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [inIframe, setInIframe] = useState(false);
  const [fullUrl, setFullUrl] = useState("");

  useEffect(() => {
    try {
      setInIframe(window.self !== window.top);
      setFullUrl(window.location.origin);
    } catch {
      setInIframe(true);
    }
  }, []);

  if (isInstalled) return null;

  async function handleClick() {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  }

  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        onClick={handleClick}
        aria-label={label}
        title="Instalar como aplicación en tu computadora o teléfono (gratis)"
        className={compact ? "px-2 sm:px-2.5" : undefined}
      >
        <Download className="h-4 w-4" />
        <span className={compact ? "hidden md:inline" : undefined}>{label}</span>
      </Button>

      <Dialog open={showGuide} onOpenChange={setShowGuide}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="page-title flex items-center gap-2 text-2xl">
              {isIOS ? (
                <Smartphone className="h-5 w-5 text-accent" />
              ) : (
                <Laptop className="h-5 w-5 text-accent" />
              )}
              Instalar El Nonno gratis
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm text-muted-foreground">
            {inIframe ? (
              <>
                <p>
                  Estás viendo el sistema dentro del editor. Para instalarlo como programa en tu
                  computadora o teléfono sin barras externas, ábrelo primero en una pestaña
                  independiente:
                </p>
                {fullUrl && (
                  <Button variant="accent" className="w-full" asChild>
                    <a href={fullUrl} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="h-4 w-4" /> Abrir aplicación en pestaña completa
                    </a>
                  </Button>
                )}
                <p className="text-xs">
                  Al abrirse aparte, toca <b>Instalar app</b> o el ícono de instalar en la barra del
                  navegador.
                </p>
              </>
            ) : isIOS ? (
              <ol className="list-decimal space-y-2 pl-5">
                <li>
                  Abre esta página en <b className="text-foreground">Safari</b>.
                </li>
                <li>
                  Toca el botón{" "}
                  <b className="inline-flex items-center gap-1 text-foreground">
                    <Share className="h-3.5 w-3.5" /> Compartir
                  </b>{" "}
                  en la barra inferior.
                </li>
                <li>
                  Selecciona <b className="text-foreground">Agregar a inicio</b> y luego{" "}
                  <b className="text-foreground">Agregar</b>.
                </li>
              </ol>
            ) : (
              <ol className="list-decimal space-y-2 pl-5">
                <li>
                  En <b className="text-foreground">Google Chrome</b> o{" "}
                  <b className="text-foreground">Microsoft Edge</b> (PC o Android), busca el ícono
                  de <b className="text-foreground">Instalar</b> a la derecha de la barra de
                  direcciones o abre el menú (<b className="text-foreground">⋮</b>).
                </li>
                <li>
                  Elige <b className="text-foreground">Guardar y compartir → Instalar El Nonno</b>{" "}
                  (o <b className="text-foreground">Instalar aplicación</b>).
                </li>
                <li>
                  Se creará un ícono directo en tu escritorio para abrirlo como un programa
                  independiente, sin barra del navegador.
                </li>
              </ol>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="accent" onClick={() => setShowGuide(false)}>
              Entendido
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
