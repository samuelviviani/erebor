import { AlertRows } from "../components/Alerts";
import { useLiveConfig } from "../components/LiveConfig";
import { Group, Item } from "../components/rows";
import { Button } from "../components/ui";
import { useT } from "../lib/i18n";
import { useApp, useRemote } from "../lib/store";
import { NotifyGroup } from "./Settings";

/**
 * What is worth a warning on the open computer, and where that computer sends it. This
 * one sends through the app: its channels are the app's settings, not repeated here.
 */
export default function Notifications() {
  const t = useT();
  const { c, save } = useLiveConfig();
  const remote = useRemote();
  const setPage = useApp((s) => s.setPage);
  const many = useApp((s) => s.target != null || (s.fleet?.devices.length ?? 0) > 1);
  return (
    <div className="space-y-7">
      {(many || !remote) && (
        <Group title={t("section.notifications")}>
          {many && <AlertRows value={c.alerts} onChange={(alerts) => save({ ...c, alerts })} />}
          {!remote && (
            <Item label={t("notify.channels")} hint={t("notify.inApp.hint")}>
              <Button size="sm" onClick={() => setPage("settings")}>
                {t("notify.inApp.open")}
              </Button>
            </Item>
          )}
        </Group>
      )}
      {remote && <NotifyGroup c={c} save={save} own={false} />}
    </div>
  );
}
