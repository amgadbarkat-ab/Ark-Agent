import { createFileRoute } from "@tanstack/react-router";
import React from "react";
import {
  PageRows,
  PageSection,
  PageShell,
} from "@/components/layout/page-shell";
import { MessageListPreference } from "@/components/settings/message-list-preference";
import { NotificationSettings } from "@/components/settings/notifications";
import { StandingInstructions } from "@/components/settings/standing-instructions";
import { useTheme } from "@/components/theme-provider";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item";
import { Segments } from "@/components/ui/segments";
import { Separator } from "@/components/ui/separator";
import { formatHotkey, HOTKEYS } from "@/lib/hotkeys/hotkeys";
import { switchLanguage, useLanguage, useT } from "@/lib/i18n";

export const Route = createFileRoute("/_authed/settings/")({
  component: RouteComponent,
});

function RouteComponent() {
  const { choice, choose } = useTheme();
  const language = useLanguage();
  const t = useT();

  /*
   * The measurements that used to be written out here now live in `PageShell`, which Skills, Admin
   * and this screen all render through. The reason they match is no longer that somebody remembered
   * to copy them.
   *
   * Connected accounts used to be a section below. It is its own screen now: a connector can need
   * more from a person than one switch, and a section cannot grow a page's worth of that.
   */
  return (
    <PageShell
      description={t(
        "How ArkAgent looks and behaves for you. Message list preferences sync with your account. Theme is saved in this browser.",
      )}
      title={t("Preferences")}
    >
      <PageSection title={t("General")}>
        <PageRows>
          <Item size="sm">
            <ItemContent className="min-w-[230px]">
              <ItemTitle id="appearance">{t("Appearance")}</ItemTitle>
              <ItemDescription className="line-clamp-none">
                {t("System follows your computer's light or dark setting.")}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <Segments
                labelledBy="appearance"
                onChange={choose}
                options={[
                  { value: "system", label: t("System") },
                  { value: "light", label: t("Light") },
                  { value: "dark", label: t("Dark") },
                ]}
                value={choice}
              />
            </ItemActions>
          </Item>
          <Separator />
          {/* Per device, like the theme. The whole app follows it (#108). */}
          <Item size="sm">
            <ItemContent className="min-w-[230px]">
              <ItemTitle id="language">{t("settings.language")}</ItemTitle>
              <ItemDescription className="line-clamp-none">
                {t("settings.languageHint")}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <Segments
                labelledBy="language"
                onChange={switchLanguage}
                options={[
                  { value: "en", label: "English", lang: "en" },
                  { value: "el", label: "Ελληνικά", lang: "el" },
                ]}
                value={language}
              />
            </ItemActions>
          </Item>
        </PageRows>
        <MessageListPreference />
      </PageSection>
      {/*
       * Above the shortcuts and below the appearance preferences, because it is the only thing on this
       * screen that changes what a coworker says rather than what this browser looks like.
       */}
      <StandingInstructions />
      {/* Per device, because only a browser can be asked for permission, so it is not an account setting. */}
      <NotificationSettings />
      {/*
       * Drawn from the same registry the listeners match against, so this list is what the keys
       * actually do rather than what somebody remembered they did. Read-only on purpose: these
       * are not rebindable, and a row with nothing to click says so by having nothing to click.
       */}
      <PageSection title={t("Keyboard shortcuts")}>
        <PageRows>
          {HOTKEYS.map((hotkey, index) => (
            <React.Fragment key={hotkey.id}>
              <Item size="sm">
                <ItemContent>
                  <ItemTitle>{hotkey.label}</ItemTitle>
                  <ItemDescription>{hotkey.description}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <span className="flex gap-1">
                    {formatHotkey(hotkey.combo).map((part) => (
                      <kbd
                        className="rounded-md border bg-muted px-1.5 py-0.5 font-sans text-xs text-muted-foreground"
                        key={part}
                      >
                        {part}
                      </kbd>
                    ))}
                  </span>
                </ItemActions>
              </Item>
              {index !== HOTKEYS.length - 1 && <Separator />}
            </React.Fragment>
          ))}
        </PageRows>
      </PageSection>
    </PageShell>
  );
}
