/**
 * The two ways to activate, one at a time (v0.1.81): a free trial by email, or a key the person
 * already has. They used to stand one above the other, and both looked like something to fill in.
 *
 * Both forms stay in the page while the other shows, so what was typed, an error, or the wait for the
 * emailed code is still there on the way back. Where no trial can be started, the key form is alone
 * and there are no tabs.
 */
import { Tabs } from "@base-ui/react/tabs";
import { useT } from "@/lib/i18n";
import type { Activation } from "@/lib/trial/queries";
import { ActivationForm } from "./activation-form";
import { SelfServeTrial } from "./self-serve-trial";

const TAB =
  "flex min-h-9 items-center justify-center rounded-[9px] px-3 py-1.5 text-center text-sm leading-snug font-medium text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-active:bg-accent data-active:text-accent-foreground";

const PANEL =
  "rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function ActivationTabs({
  activation,
  onActivated,
}: {
  /** Undefined while it could not be read: the key form still works. */
  activation: Activation | undefined;
  onActivated: () => void;
}) {
  const t = useT();
  if (!activation?.selfServeTrial)
    return <ActivationForm onActivated={onActivated} />;
  return (
    <Tabs.Root className="flex w-full flex-col gap-5" defaultValue="trial">
      <Tabs.List
        aria-label={t("Activate ArkAgent")}
        className="grid grid-cols-2 gap-px rounded-[11px] border border-input bg-background p-[2px]"
      >
        <Tabs.Tab className={TAB} value="trial">
          {t("Start a free 7-day trial")}
        </Tabs.Tab>
        <Tabs.Tab className={TAB} value="key">
          {t("I have a licence or trial key")}
        </Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel className={PANEL} keepMounted value="trial">
        <SelfServeTrial activation={activation} onActivated={onActivated} />
      </Tabs.Panel>
      <Tabs.Panel className={PANEL} keepMounted value="key">
        <ActivationForm onActivated={onActivated} />
      </Tabs.Panel>
    </Tabs.Root>
  );
}
