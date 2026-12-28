import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { useTheme } from "@/shared/theme/theme-context";
import { useCustomization } from "@/shared/customization/preferences";

/** Puts this person's theme, menu and layouts back to the defaults, after asking: what they set up cannot be recovered. */
export function ResetUiButton({ size, onReset }: { size?: "sm"; onReset: (message: string) => void }) {
  const { setMode } = useTheme();
  const { resetPrefs } = useCustomization();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button type="button" variant="secondary" size={size} allowOffline onClick={() => setAsking(true)}>
        <RotateCcw className="h-4 w-4" aria-hidden="true" />
        <span>Reset look and layout</span>
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Reset look and layout?"
        description="Your theme, menu, Gym desk and list layouts go back to the defaults."
        consequence="The choices you made are lost. Gym records are not touched, and nobody else's screen changes."
        confirmLabel="Reset to defaults"
        onConfirm={() => {
          setMode("dark");
          resetPrefs();
          setAsking(false);
          onReset("Your look and layout are back to the defaults.");
        }}
      />
    </>
  );
}
