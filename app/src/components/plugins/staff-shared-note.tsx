import { useT } from "@/lib/i18n";
import { sharedWithStaff } from "@/lib/plugins/staff-shared";

/** One sentence where a shared built-in tool is given to a digital employee (F4). */
export function StaffSharedNote({ pluginKey }: { pluginKey: string }) {
  const t = useT();
  if (!sharedWithStaff(pluginKey)) return null;
  return (
    <p className="mt-2 text-muted-foreground text-sm">
      {t("Staff who use this digital employee can use these too.")}
    </p>
  );
}
