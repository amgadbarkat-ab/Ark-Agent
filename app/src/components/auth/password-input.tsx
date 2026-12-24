import { IconEye, IconEyeOff } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";

/**
 * A password field with a button that shows what was typed. Hidden to begin with, each field on its
 * own, and hidden again when the form is sent: a password stays on the screen only while somebody is
 * looking at it, and what a password manager sees at that moment is a password field.
 */
export function PasswordInput({
  id,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "type" | "id"> & { id: string }) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const field = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const form = field.current?.closest("form");
    const hide = () => setShown(false);
    form?.addEventListener("submit", hide);
    return () => form?.removeEventListener("submit", hide);
  }, []);

  return (
    <span className="relative block" ref={field}>
      <Input
        {...props}
        className="pr-11"
        id={id}
        type={shown ? "text" : "password"}
      />
      <button
        aria-controls={id}
        aria-label={shown ? t("Hide password") : t("Show password")}
        className="absolute inset-y-0 right-0 inline-flex w-11 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={() => setShown(!shown)}
        type="button"
      >
        {shown ? (
          <IconEyeOff aria-hidden="true" className="size-[18px]" />
        ) : (
          <IconEye aria-hidden="true" className="size-[18px]" />
        )}
      </button>
    </span>
  );
}
