import {
  IconAdjustments,
  IconArrowsExchange,
  IconBrain,
  IconClock,
  IconPencil,
  IconPlugConnected,
  IconPuzzle,
  IconUser,
} from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { ZodType } from "zod";
import { AbstractAvatar } from "@/components/agents/abstract-avatar";
import { AgentIconItem } from "@/components/agents/agent-icon-item";
import { AgentUsageSection } from "@/components/agents/agent-usage-section";
import { CallbackTokenPanel } from "@/components/agents/callback-token-panel";
import { ChatSummarySection } from "@/components/agents/chat-summary-section";
import { HandoffPanel } from "@/components/agents/handoff-panel";
import { LockedInstructionsItem } from "@/components/agents/locked-instructions";
import { MemoriesSection } from "@/components/agents/memories-section";
import { ShareDialog } from "@/components/marketplace/share-dialog";
import { RoutinesList } from "@/components/routines/routines-list";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  type AgentFormValues,
  agentFormSchema,
  agentInputFrom,
  instructionsSchema,
} from "@/lib/agents/form";
import {
  deleteAgentMutationOptions,
  duplicateAgentMutationOptions,
  setAgentHiddenMutationOptions,
  setPrimaryAgentMutationOptions,
  updateAgentMutationOptions,
} from "@/lib/agents/mutations";
import { type AgentProfile, agentQueryOptions } from "@/lib/agents/queries";
import { currentUserQueryOptions } from "@/lib/auth/queries";
import { cloudQueryOptions } from "@/lib/cloud/queries";
import { isComposing } from "@/lib/composing";
import { sentenceNow, tNow, useT } from "@/lib/i18n";
import { agentPluginsQueryOptions } from "@/lib/plugins/queries";
import { readToolName } from "@/lib/plugins/tool-name";
import { useCreateBlocked } from "@/lib/trial/use-create-blocked";
import { useLockedInstructions } from "@/lib/trial/use-locked-instructions";

/**
 * A coworker, in a dialog with its own sidebar.
 *
 * The agents screen used to slide this in as a side panel; a profile carries enough distinct
 * concerns — who it is, where it runs, what it may hand work to, and what can be done to it — that
 * a single scrolling column buried the later ones. Each concern is a section here, and the sidebar
 * is the map.
 */
export function AgentDialog({
  agentId,
  open,
  onClose,
}: {
  /** Which coworker to show. Null renders nothing but keeps the dialog mounted for its exit. */
  agentId: string | null;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog onOpenChange={(next) => !next && onClose()} open={open}>
      {/* p-0/overflow-hidden hands the popup's rounding to the sidebar; wider than the default
          dialog because it holds a two-pane layout, which is the stated reason to deviate. */}
      {/* Tall enough that General's rows and its Delete sit on screen together; the popup's own
          max-h-[85svh] still caps it on a short display, where the main pane scrolls. */}
      <DialogContent className="overflow-hidden p-0 md:max-h-[680px] md:max-w-[700px] lg:max-w-[800px]">
        {/* Keyed by coworker so the section and edit state never carry over from another one. */}
        {agentId ? <AgentDialogBody agentId={agentId} key={agentId} /> : null}
      </DialogContent>
    </Dialog>
  );
}

const SECTIONS = [
  { id: "general", name: tNow("General"), icon: IconUser },
  { id: "access", name: tNow("Access"), icon: IconPuzzle },
  { id: "connection", name: tNow("Connection"), icon: IconPlugConnected },
  { id: "handoff", name: tNow("Handoff"), icon: IconArrowsExchange },
  { id: "memories", name: tNow("Memories"), icon: IconBrain },
  { id: "routines", name: tNow("Routines"), icon: IconClock },
  { id: "manage", name: tNow("Manage"), icon: IconAdjustments },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

function AgentDialogBody({ agentId }: { agentId: string }) {
  const t = useT();
  const [section, setSection] = useState<SectionId>("general");
  const agent = useQuery(agentQueryOptions(agentId));

  if (agent.isPending) {
    return (
      <div className="flex h-[640px] max-h-[80svh] flex-col gap-4 p-6">
        <Skeleton className="h-6 w-44" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }
  if (agent.error || !agent.data) {
    return (
      <p className="p-6 text-sm text-destructive" role="alert">
        {t("Could not load this digital employee.")}
      </p>
    );
  }
  const profile = agent.data;
  const active = SECTIONS.find((candidate) => candidate.id === section);

  return (
    <>
      <DialogTitle className="sr-only">{profile.name}</DialogTitle>
      {/* min-h-full overrides the provider's own min-h-svh, which is sized for a page. */}
      <SidebarProvider className="min-h-full items-start">
        <Sidebar className="hidden md:flex" collapsible="none">
          {/* Who this dialog is about, said once here rather than repeated per section. */}
          <SidebarHeader className="flex-row items-center gap-3 p-4">
            <AbstractAvatar
              name={profile.name}
              image={profile.avatarImage}
              size={36}
            />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-sm font-medium">
                {profile.name}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {sentenceNow(profile.title)}
              </span>
            </div>
          </SidebarHeader>
          <SidebarContent className="mt-2">
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu className="gap-px">
                  {SECTIONS.map((item) => (
                    <SidebarMenuItem key={item.id}>
                      <SidebarMenuButton
                        isActive={item.id === section}
                        onClick={() => setSection(item.id)}
                      >
                        <item.icon />
                        <span>{item.name}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
        </Sidebar>
        <main className="flex h-[640px] max-h-[80svh] flex-1 flex-col overflow-hidden">
          {/*
           * The sidebar hides below md, and without this strip that left the sections unreachable
           * on a phone: the dialog opened on General and nothing could leave it. A scrollable row
           * of the same sections, shown only where the sidebar is not. The identity the sidebar
           * header carries rides along, with room kept for the popup's close button.
           */}
          <div className="flex shrink-0 flex-col gap-2 border-b border-border p-3 pr-12 md:hidden">
            <div className="flex items-center gap-2">
              <AbstractAvatar
                name={profile.name}
                image={profile.avatarImage}
                size={28}
              />
              <span className="truncate text-sm font-medium">
                {profile.name}
              </span>
            </div>
            <div className="flex gap-1 overflow-x-auto">
              {SECTIONS.map((item) => (
                <Button
                  className="shrink-0"
                  key={item.id}
                  onClick={() => setSection(item.id)}
                  size="sm"
                  variant={item.id === section ? "secondary" : "ghost"}
                >
                  <item.icon />
                  {item.name}
                </Button>
              ))}
            </div>
          </div>
          <header className="flex h-14 shrink-0 items-center gap-2 px-6">
            <h2 className="text-sm font-medium">{active?.name}</h2>
          </header>
          <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-6 pb-6">
            {section === "general" ? (
              <GeneralSection agentId={agentId} profile={profile} />
            ) : section === "access" ? (
              <AccessSection agentId={agentId} />
            ) : section === "connection" ? (
              <ConnectionSection agentId={agentId} profile={profile} />
            ) : section === "handoff" ? (
              <HandoffPanel agentId={agentId} />
            ) : section === "memories" ? (
              <>
                <ChatSummarySection agentId={agentId} />
                <MemoriesSection
                  agentId={agentId}
                  canManage={profile.canManage}
                />
              </>
            ) : section === "routines" ? (
              <RoutinesList agentId={agentId} embedded />
            ) : (
              <ManageSection agentId={agentId} profile={profile} />
            )}
          </div>
        </main>
      </SidebarProvider>
    </>
  );
}

function GeneralSection({
  agentId,
  profile,
}: {
  agentId: string;
  profile: AgentProfile;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const updateAgent = useMutation(updateAgentMutationOptions(queryClient));
  // A trial profile's employee: its role and instruction are BlackArk's, read-only here (#116).
  const locked = useLockedInstructions(agentId);
  const { data: currentUser } = useQuery(currentUserQueryOptions());

  /*
   * One field at a time, over the whole update endpoint: the API takes the full profile, so the
   * unchanged fields ride along as they are on screen. The empty key means "keep the current one".
   */
  const save = (patch: Partial<AgentFormValues>) =>
    updateAgent.mutateAsync({
      agentId,
      input: agentInputFrom({
        name: profile.name,
        title: profile.title,
        roleDescription: profile.roleDescription,
        visibility: profile.visibility,
        /*
         * Not a built-in coworker's endpoint. That is the managed Bot's own address, which nobody
         * typed, and the route checks any endpoint it is sent as one somebody did: on a deployment
         * whose Bot is on localhost it refused every edit. Empty leaves the stored one where it is.
         */
        endpoint: profile.builtIn ? "" : (profile.endpoint ?? ""),
        authValue: "",
        ...patch,
      }),
    });

  return (
    <>
      {/* Each stands on its own — muted, not bg-card, which is invisible against a popup — and
          each edits in place: the field somebody wants to change is the only one that opens. */}
      <div className="flex flex-col gap-2">
        <AgentIconItem
          agentId={agentId}
          canManage={profile.canManage}
          image={profile.avatarImage}
          name={profile.name}
        />
        <EditableTextItem
          canManage={profile.canManage}
          label={t("Name")}
          onSave={(name) => save({ name })}
          schema={agentFormSchema.shape.name}
          value={profile.name}
        />
        <EditableTextItem
          canManage={profile.canManage}
          label={t("Title")}
          onSave={(title) => save({ title })}
          schema={agentFormSchema.shape.title}
          value={profile.title}
        />
        <EditableTextItem
          canManage={profile.canManage && !locked}
          label={t("Role")}
          multiline
          onSave={(roleDescription) => save({ roleDescription })}
          schema={agentFormSchema.shape.roleDescription}
          value={profile.roleDescription}
        />
        {profile.canManage && !profile.systemOwned && locked ? (
          <LockedInstructionsItem
            appVersion={locked.appVersion}
            canPropose={currentUser?.role === "admin"}
            current={profile.persona ?? profile.roleDescription}
            employee={{ key: locked.key, name: profile.name }}
          />
        ) : profile.canManage && !profile.systemOwned ? (
          <EditableTextItem
            canManage
            label={t("Instructions")}
            multiline
            onSave={(persona) => save({ persona })}
            placeholder={t("Using the role above")}
            schema={instructionsSchema}
            value={profile.persona ?? ""}
          />
        ) : null}
        <PrimaryItem agentId={agentId} profile={profile} />
        <VisibilityItem
          canManage={profile.canManage}
          onSave={(visibility) => save({ visibility })}
          value={profile.visibility}
        />
        <RunLocationItem
          canManage={profile.canManage}
          onSave={(runLocation) => save({ runLocation })}
          value={profile.runLocation}
        />
        {profile.systemOwned ? (
          <Item variant="muted">
            <ItemContent>
              <ItemTitle>{t("System owned")}</ItemTitle>
              <ItemDescription>
                {t(
                  "Ships with this deployment rather than belonging to a person.",
                )}
              </ItemDescription>
            </ItemContent>
          </Item>
        ) : null}
      </div>

      <Item variant="muted">
        <ItemContent>
          <ItemTitle>{t("Start channel")}</ItemTitle>
          <ItemDescription>
            {t("Open a new channel with this digital employee.")}
          </ItemDescription>
        </ItemContent>
        <ItemActions>
          <Button
            onClick={() =>
              void navigate({
                search: { agent: agentId },
                to: "/channel/new",
              })
            }
            size="sm"
          >
            {t("Start")}
          </Button>
        </ItemActions>
      </Item>

      <AgentUsageSection agentId={agentId} />
    </>
  );
}

/**
 * Whether this digital employee leads the team, and the way to make it so.
 *
 * Only its owner can choose, and never for a platform employee, which has no team to lead.
 */
function PrimaryItem({
  agentId,
  profile,
}: {
  agentId: string;
  profile: AgentProfile;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const makePrimary = useMutation(setPrimaryAgentMutationOptions(queryClient));
  if (profile.systemOwned || !profile.mine) return null;
  return (
    <Item variant="muted">
      <ItemContent>
        <ItemTitle>{t("Primary digital employee")}</ItemTitle>
        <ItemDescription>
          {profile.primary
            ? t(
                "Leads your team. The others know it is the lead, and when a request spans several roles it is the one to ask.",
              )
            : t("Your team has another lead. Make this one the lead instead.")}
        </ItemDescription>
        {makePrimary.error ? (
          <p className="text-sm text-destructive" role="alert">
            {makePrimary.error.message}
          </p>
        ) : null}
      </ItemContent>
      <ItemActions>
        {profile.primary ? (
          <span className="text-sm text-muted-foreground">{t("Primary")}</span>
        ) : (
          <Button
            disabled={makePrimary.isPending}
            onClick={() => makePrimary.mutate(agentId)}
            size="sm"
            variant="outline"
          >
            {t("Make primary")}
          </Button>
        )}
      </ItemActions>
    </Item>
  );
}

/**
 * One fact about the coworker, edited in place.
 *
 * Only the field somebody wants to change opens: Edit swaps this item — and this item alone — for
 * its input, validated against the same limits the server enforces, and Save writes just it back.
 */
function EditableTextItem({
  label,
  value,
  canManage,
  multiline = false,
  schema,
  onSave,
  placeholder,
}: {
  label: string;
  value: string;
  canManage: boolean;
  /** A textarea rather than an input, for the field that is a paragraph. */
  multiline?: boolean;
  /** The field's slice of the shared form contract, so errors match the server's limits. */
  schema: ZodType<string>;
  onSave: (draft: string) => Promise<unknown>;
  /** Shown, muted, in place of an empty value. */
  placeholder?: string;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setEditing(false);
    setError(null);
  };
  const submit = async () => {
    const parsed = schema.safeParse(draft);
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.message ?? tNow("That value does not fit."),
      );
      return;
    }
    setSaving(true);
    try {
      await onSave(parsed.data);
      close();
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : tNow("Could not save."),
      );
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <Item variant="muted">
        <ItemContent>
          <ItemTitle>{label}</ItemTitle>
        </ItemContent>
        <ItemActions className="min-w-0">
          <span
            className={`text-right text-sm text-muted-foreground ${
              multiline ? "line-clamp-2 whitespace-pre-wrap" : "truncate"
            }`}
          >
            {value || placeholder}
          </span>
          {canManage ? (
            <Button
              aria-label={t("Edit {value1}", { value1: label.toLowerCase() })}
              onClick={() => {
                setDraft(value);
                setEditing(true);
              }}
              size="icon-sm"
              variant="ghost"
            >
              <IconPencil />
            </Button>
          ) : null}
        </ItemActions>
      </Item>
    );
  }

  return (
    <Item variant="muted">
      <ItemContent>
        <ItemTitle>{label}</ItemTitle>
        {multiline ? (
          <Textarea
            autoFocus
            onChange={(event) => setDraft(event.target.value)}
            rows={4}
            value={draft}
          />
        ) : (
          <Input
            autoFocus
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              // Not the Enter that confirms a composed character: that one would save the value
              // before the person has finished typing it.
              if (event.key === "Enter" && !isComposing(event)) {
                event.preventDefault();
                void submit();
              }
            }}
            value={draft}
          />
        )}
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-1 flex gap-2">
          <Button disabled={saving} onClick={() => void submit()} size="sm">
            {saving ? tNow("Saving…") : tNow("Save")}
          </Button>
          <Button disabled={saving} onClick={close} size="sm" variant="outline">
            {t("Cancel")}
          </Button>
        </div>
      </ItemContent>
    </Item>
  );
}

/**
 * Visibility is two named choices, so it edits as a select that writes on pick — no open state and
 * no Save, because there is no draft worth holding: the pick is the whole of the change.
 */
function VisibilityItem({
  value,
  canManage,
  onSave,
}: {
  value: AgentProfile["visibility"];
  canManage: boolean;
  onSave: (visibility: AgentProfile["visibility"]) => Promise<unknown>;
}) {
  const t = useT();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <Item variant="muted">
      <ItemContent>
        <ItemTitle>{t("Visibility")}</ItemTitle>
        <ItemDescription>
          {value === "private"
            ? t("Only you can see it and start channels with it.")
            : t("Everyone in the deployment can find and use it.")}
        </ItemDescription>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </ItemContent>
      <ItemActions>
        {canManage ? (
          <Select
            disabled={saving}
            // The label map, so the closed trigger says "Private" rather than the raw value.
            items={{ private: "Private", public: "Public" }}
            onValueChange={async (next) => {
              if (next === value) return;
              setError(null);
              setSaving(true);
              try {
                await onSave(next as AgentProfile["visibility"]);
              } catch (failure) {
                setError(
                  failure instanceof Error
                    ? failure.message
                    : tNow("Could not save."),
                );
              } finally {
                setSaving(false);
              }
            }}
            value={value}
          >
            <SelectTrigger className="w-28">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="private">{t("Private")}</SelectItem>
              <SelectItem value="public">{t("Public")}</SelectItem>
            </SelectContent>
          </Select>
        ) : (
          <span className="text-sm text-muted-foreground">
            {value === "private" ? tNow("Private") : tNow("Public")}
          </span>
        )}
      </ItemActions>
    </Item>
  );
}

/**
 * Where this coworker runs: on Ark's computers, or on the person's own.
 *
 * Shown only on a hosted service with customers, where the choice means something (a company's own
 * deployment runs everything on its own machines) and only while cloud running is not switched off.
 * It writes on pick, like visibility. A coworker set to run on the person's computer is never run in
 * the cloud behind their back, and the cloud costs only what is used (Settings, Plan).
 */
function RunLocationItem({
  value,
  canManage,
  onSave,
}: {
  value: AgentProfile["runLocation"];
  canManage: boolean;
  onSave: (runLocation: AgentProfile["runLocation"]) => Promise<unknown>;
}) {
  const t = useT();
  const cloud = useQuery(cloudQueryOptions());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const status = cloud.data?.cloud;
  if (!status?.hosted || status.mode === "off") return null;

  return (
    <Item variant="muted">
      <ItemContent>
        <ItemTitle>{t("Where it runs")}</ItemTitle>
        <ItemDescription>
          {value === "device"
            ? t(
                "On your own computer, in the Ark desktop app. Included, and never run in the cloud instead.",
              )
            : status.addOn
              ? t(
                  "On Ark's computers. Paid at cost, only while it is working, once you switch cloud running on in Settings, Plan.",
                )
              : t("On Ark's computers.")}
        </ItemDescription>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </ItemContent>
      <ItemActions>
        {canManage ? (
          <Select
            disabled={saving}
            items={{ cloud: "Ark's cloud", device: "My computer" }}
            onValueChange={async (next) => {
              if (next === value) return;
              setError(null);
              setSaving(true);
              try {
                await onSave(next as AgentProfile["runLocation"]);
              } catch (failure) {
                setError(
                  failure instanceof Error
                    ? failure.message
                    : tNow("Could not save."),
                );
              } finally {
                setSaving(false);
              }
            }}
            value={value}
          >
            <SelectTrigger aria-label={t("Where it runs")} className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="cloud">{t("Ark's cloud")}</SelectItem>
              <SelectItem value="device">{t("My computer")}</SelectItem>
            </SelectContent>
          </Select>
        ) : (
          <span className="text-sm text-muted-foreground">
            {value === "device" ? t("My computer") : t("Ark's cloud")}
          </span>
        )}
      </ItemActions>
    </Item>
  );
}

/** "google-drive" as "Google Drive": the connector key, said the way a person would. */
function connectorName(key: string): string {
  return key
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word[0]?.toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * What this coworker may reach when it works: its granted connectors, one row each, and its skills.
 *
 * Read from the same snapshot the runtime offers the Bot, so this shows what a run would actually
 * hold rather than a second opinion. Read-only on purpose — granting is an administrator's, made on
 * the Plugins screens, and a row of switches here would be a second place for the same decision.
 */
function AccessSection({ agentId }: { agentId: string }) {
  const t = useT();
  const plugins = useQuery(agentPluginsQueryOptions(agentId));

  if (plugins.isPending) return null;
  if (plugins.error || !plugins.data) {
    return (
      <p className="text-sm text-destructive" role="alert">
        {t("What this digital employee may reach could not be loaded.")}
      </p>
    );
  }

  /* One row per connector, carrying what a person recognises: the tools' names, not their count. */
  const connectors = new Map<string, string[]>();
  for (const tool of plugins.data.tools) {
    const key = tool.ref.split("/")[0] ?? tool.ref;
    let label = readToolName(tool.toolName).label;
    /*
     * Vendors prefix every tool with their own name — "Notion create pages" — which next to a row
     * already titled Notion reads as a stutter. Stripped only as a leading word, and re-cased, so
     * "Notion search" becomes "Search" while "Search notion pages" is left alone.
     */
    const prefix = `${key.toLowerCase()} `;
    if (label.toLowerCase().startsWith(prefix)) {
      const rest = label.slice(prefix.length);
      label = rest ? rest[0]?.toUpperCase() + rest.slice(1) : label;
    }
    const labels = connectors.get(key) ?? [];
    labels.push(label);
    connectors.set(key, labels);
  }
  const skills = plugins.data.skills;

  if (connectors.size === 0 && skills.length === 0) {
    return (
      <Empty className="h-[180px] border border-dashed">
        <EmptyHeader>
          <EmptyTitle className="text-muted-foreground">
            {t("Nothing granted yet")}
          </EmptyTitle>
          <EmptyDescription>
            {t(
              "An administrator grants connectors and skills from the Plugins screens. Until then this digital employee can converse, and nothing more.",
            )}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {t(
          "What this digital employee may reach when it works. Granted by an administrator on the Plugins screens; anything not listed is refused when called.",
        )}
      </p>
      <div className="flex flex-col gap-2">
        {[...connectors.entries()].map(([key, labels]) => (
          <Item key={key} variant="muted">
            <ItemContent>
              <ItemTitle>{connectorName(key)}</ItemTitle>
              <ItemDescription>
                {labels.slice(0, 4).join(", ")}
                {labels.length > 4
                  ? ` ${tNow("and {count} more", { count: labels.length - 4 })}`
                  : ""}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <span className="text-sm text-muted-foreground tabular-nums">
                {labels.length === 1
                  ? tNow("1 tool")
                  : tNow("{count} tools", { count: labels.length })}
              </span>
            </ItemActions>
          </Item>
        ))}
        {skills.map((skill) => (
          <Item key={skill.slug} variant="muted">
            <ItemContent>
              <ItemTitle>{sentenceNow(skill.title)}</ItemTitle>
              <ItemDescription>{sentenceNow(skill.summary)}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <span className="text-sm text-muted-foreground">
                {t("Skill")}
              </span>
            </ItemActions>
          </Item>
        ))}
      </div>
    </>
  );
}

function ConnectionSection({
  agentId,
  profile,
}: {
  agentId: string;
  profile: AgentProfile;
}) {
  const t = useT();
  /*
   * A built-in coworker is done the moment it exists: it runs on the deployment's own Bot, whose
   * process already holds the deployment's tool credential, so its tool calls authenticate with no
   * setup. Showing it the endpoint and the callback-token panel told the person the opposite —
   * an internal address they never typed, and a credential they were never supposed to need.
   */
  if (!profile.endpoint || profile.builtIn) {
    return (
      <p className="text-sm text-muted-foreground">
        {t(
          "Runs on this deployment's own digital employee. Nothing to connect and nothing to authenticate: its tool calls are covered by the deployment's own credential.",
        )}
      </p>
    );
  }
  return (
    <>
      <section className="grid gap-2">
        <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("Endpoint")}
        </h2>
        <p className="break-all font-mono text-sm">{profile.endpoint}</p>
      </section>
      {profile.canManage ? (
        <CallbackTokenPanel
          agentId={agentId}
          hasToken={profile.hasCallbackToken}
        />
      ) : null}
    </>
  );
}

function ManageSection({
  agentId,
  profile,
}: {
  agentId: string;
  profile: AgentProfile;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [sharing, setSharing] = useState(false);
  const setHidden = useMutation(setAgentHiddenMutationOptions(queryClient));
  const duplicateAgent = useMutation(
    duplicateAgentMutationOptions(queryClient),
  );
  const deleteAgent = useMutation(deleteAgentMutationOptions(queryClient));
  const actionError = setHidden.error ?? duplicateAgent.error;
  const createBlocked = useCreateBlocked();

  return (
    <>
      {/* The same gap the General items keep, so the two screens read as one list style. */}
      <div className="flex flex-col gap-2">
        <Item variant="muted">
          <ItemContent>
            <ItemTitle>
              {profile.hidden ? tNow("Hidden") : tNow("Hide")}
            </ItemTitle>
            <ItemDescription>
              {profile.hidden
                ? t(
                    "Hidden from your agents list. This changes nothing for anyone else.",
                  )
                : t(
                    "Take it off your agents list. This changes nothing for anyone else.",
                  )}
            </ItemDescription>
          </ItemContent>
          <ItemActions>
            <Button
              disabled={setHidden.isPending}
              onClick={async () => {
                await setHidden.mutateAsync({
                  agentId,
                  hidden: !profile.hidden,
                });
                if (!profile.hidden)
                  await navigate({ search: {}, to: "/agents" });
              }}
              size="sm"
              variant="outline"
            >
              {setHidden.isPending
                ? profile.hidden
                  ? tNow("Unhiding…")
                  : tNow("Hiding…")
                : profile.hidden
                  ? tNow("Unhide")
                  : tNow("Hide")}
            </Button>
          </ItemActions>
        </Item>

        <Item variant="muted">
          <ItemContent>
            <ItemTitle>{t("Duplicate")}</ItemTitle>
            <ItemDescription>
              {createBlocked ??
                t("A copy of your own, with no key and no channels.")}
            </ItemDescription>
          </ItemContent>
          <ItemActions>
            <Button
              disabled={duplicateAgent.isPending || createBlocked !== null}
              onClick={async () => {
                const copy = await duplicateAgent.mutateAsync(agentId);
                await navigate({ search: { agent: copy.id }, to: "/agents" });
              }}
              size="sm"
              variant="outline"
            >
              {duplicateAgent.isPending
                ? tNow("Duplicating…")
                : tNow("Duplicate")}
            </Button>
          </ItemActions>
        </Item>

        {profile.mine && !profile.systemOwned ? (
          <Item variant="muted">
            <ItemContent>
              <ItemTitle>{t("Share")}</ItemTitle>
              <ItemDescription>
                {t(
                  "Put it in the marketplace as a guide others can read. They cannot install, copy or export it.",
                )}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button
                onClick={() => setSharing(true)}
                size="sm"
                variant="outline"
              >
                {t("Share")}
              </Button>
            </ItemActions>
          </Item>
        ) : null}

        {profile.canManage ? (
          <Item variant="muted">
            <ItemContent>
              <ItemTitle>{t("Delete")}</ItemTitle>
              <ItemDescription>{t("This cannot be undone.")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button
                onClick={() => setConfirmingDelete(true)}
                size="sm"
                variant="destructive"
              >
                {t("Delete")}
              </Button>
            </ItemActions>
          </Item>
        ) : null}
      </div>

      {actionError ? (
        <p className="text-sm text-destructive" role="alert">
          {actionError.message}
        </p>
      ) : null}

      <ShareDialog
        agent={{ id: agentId, name: profile.name, title: profile.title }}
        onOpenChange={setSharing}
        open={sharing}
      />

      {/* Stacked over the agent dialog: destroying something deserves its own moment, and the
          question keeps the name in it so the wrong tab cannot delete the wrong coworker. */}
      <Dialog
        onOpenChange={(next) => !next && setConfirmingDelete(false)}
        open={confirmingDelete}
      >
        <DialogContent
          className="max-w-sm"
          overlayClassName="bg-black/20 supports-backdrop-filter:backdrop-blur-sm"
        >
          <DialogHeader>
            <DialogTitle>
              {tNow("Delete {name}?", { name: profile.name })}
            </DialogTitle>
            <DialogDescription>{t("This cannot be undone.")}</DialogDescription>
          </DialogHeader>
          {deleteAgent.error ? (
            <p className="mt-4 text-sm text-destructive" role="alert">
              {deleteAgent.error.message}
            </p>
          ) : null}
          <DialogFooter className="mt-4">
            <Button
              onClick={() => setConfirmingDelete(false)}
              size="sm"
              variant="outline"
            >
              {t("Cancel")}
            </Button>
            <Button
              disabled={deleteAgent.isPending}
              onClick={async () => {
                await deleteAgent.mutateAsync(agentId);
                await navigate({ search: {}, to: "/agents" });
              }}
              size="sm"
              variant="destructive"
            >
              {deleteAgent.isPending ? tNow("Deleting…") : tNow("Delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
