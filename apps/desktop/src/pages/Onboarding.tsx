import {
  ChevronLeft,
  ChevronRight,
  Coins,
  Monitor,
  TrendingUp,
  Wallet,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CoinIcon } from "../components/CoinIcon";
import { CurrencyPicker } from "../components/Currency";
import { moveWindow } from "../components/Layout";
import { Logo } from "../components/Logo";
import { LevelPicker, RunButton, type Level } from "../components/MiningControls";
import { ComputerStage, DayStage, PayoutStage, PlanStage } from "../components/OnboardingStage";
import { payoutCoin } from "../components/PayoutCard";
import {
  applyDestination,
  destinationOf,
  PayoutChoice,
  payoutMode,
  type Destination,
} from "../components/PayoutChoice";
import { NumberField } from "../components/rows";
import { Rules } from "../components/RuleTiles";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../components/shadcn/collapsible";
import { AntivirusCard, JobProgress, MinerSetup } from "../components/shared";
import { Snowfall } from "../components/Snow";
import { Button, cx } from "../components/ui";
import { api, type AppConfig, type HardwareInfo } from "../lib/api";
import { shortAddress } from "../lib/format";
import { toastError, useT } from "../lib/i18n";
import { useAppPick } from "../lib/store";

// One screen each: what Erebor does, where earnings go, this computer, start.
const STEPS = ["welcome", "account", "pc", "ready"] as const;
type Step = (typeof STEPS)[number];

export default function Onboarding() {
  const t = useT();
  const { config, saveConfig, info, status, refreshStatus, setPage, setupLocal, setSetupLocal } =
    useAppPick(
      "config",
      "saveConfig",
      "info",
      "status",
      "refreshStatus",
      "setPage",
      "setupLocal",
      "setSetupLocal",
    );
  const [draft, setDraft] = useState<AppConfig>(config!);
  const [step, setStep] = useState<Step>("welcome");
  const [hw, setHw] = useState<HardwareInfo | null>(null);
  const [payoutText, setPayoutText] = useState(() => destinationOf(config!));
  const [dest, setDest] = useState<Destination | null>(null);
  const walletOk = !!dest;
  const [saving, setSaving] = useState(false);
  const [skipDefender, setSkipDefender] = useState(false);
  const live = config!; // backend copy: the installed miner lands there directly
  const job = status?.job;
  const installing = job?.kind === "install" && !job.done;

  // Preparing the PC: detect hardware and install the pinned miners without asking:
  // XMRig for the CPU, plus SRBMiner when there is a usable GPU and a Kryptex ID.
  const tried = useRef<Set<string>>(new Set());
  const [attempt, setAttempt] = useState(0); // "Retry" after a failed install
  const retry = () => {
    tried.current.clear();
    setAttempt((n) => n + 1);
  };
  // Windows: installing before the Defender choice would get the miner quarantined.
  const waitDefender =
    !!info?.platform.startsWith("windows") && !live.defenderAllowed && !skipDefender;
  const gpu = hw?.gpus.find((g) =>
    /nvidia|geforce|amd|radeon/i.test(`${g.vendor ?? ""} ${g.name}`),
  );
  // Monero is mined with the processor only; every other destination can use the GPU.
  const wantsGpu = !!gpu && !!dest && dest.coin !== "XMR" && !!info?.srbminerPinnedAvailable;
  useEffect(() => {
    if (step !== "pc") return;
    if (!hw) {
      api
        .detectHardware()
        .then(setHw)
        .catch(() => {});
      return;
    }
    if (installing || waitDefender) return;
    const kind =
      !live.miner.path && info?.xmrigPinnedAvailable
        ? "xmrig"
        : wantsGpu && !live.srbminer.path
          ? "srbminer"
          : wantsGpu && !live.lolminer.path && info?.lolminerPinnedAvailable
            ? "lolminer"
            : null;
    if (!kind || tried.current.has(kind)) return;
    tried.current.add(kind);
    api
      .installMiner(kind)
      .then(refreshStatus)
      .catch((e) => toastError(e));
  }, [
    step,
    hw,
    installing,
    waitDefender,
    live.miner.path,
    live.srbminer.path,
    live.lolminer.path,
    attempt,
  ]);
  // GPU miners are a bonus: a failed download does not block the setup.
  const gpuDone = (k: "srbminer" | "lolminer") => !!live[k].path || tried.current.has(k);
  const pcReady =
    !!live.miner.path && !installing && (!wantsGpu || (gpuDone("srbminer") && gpuDone("lolminer")));

  const idx = STEPS.indexOf(step);
  const go = (d: 1 | -1) => setStep(STEPS[Math.max(0, Math.min(STEPS.length - 1, idx + d))]);

  const busy = async (f: () => Promise<unknown>) => {
    setSaving(true);
    try {
      await f();
    } catch (e) {
      toastError(e);
    } finally {
      setSaving(false);
    }
  };
  // Miners are only installed for real mining (`erebor demo on` may have come first).
  const begin = () =>
    busy(async () => {
      if (live.demoMode) await saveConfig({ ...live, demoMode: false });
      go(1);
    });
  // Managing other computers needs no mining set up here.
  const openDevices = () =>
    busy(async () => {
      await saveConfig({ ...draft, defaultView: "devices", mineHere: false });
      setSetupLocal(false);
      setPage("dashboard");
    });
  const finish = (start: boolean, demoMode = false) =>
    busy(async () => {
      await saveConfig({
        ...(dest ? applyDestination(draft, dest) : draft),
        demoMode,
        onboardingCompleted: true,
        mineHere: true,
        defaultView: draft.defaultView || "mining",
      });
      setSetupLocal(false);
      if (start) {
        await api.startMining();
        await refreshStatus();
      }
    });

  const { energy, performance: perf } = draft;
  const setEnergy = (p: Partial<typeof energy>) =>
    setDraft((d) => ({ ...d, energy: { ...d.energy, ...p } }));
  const level: Level = perf.preset === "custom" ? "balanced" : perf.preset;
  const describe = (l: Level) => t(`home.mode.${wantsGpu ? "gpu." : ""}${l}.desc`);
  const advice = !gpu
    ? "cpu"
    : wantsGpu
      ? "gpu"
      : dest?.coin === "XMR"
        ? "gpuMonero"
        : dest
          ? "gpuOff"
          : "gpuLater";

  return (
    <div className="flex h-full overflow-hidden">
      {/* What the step is about, drawn; it follows what is chosen beside. */}
      <div
        onMouseDown={moveWindow}
        className="canvas relative flex min-w-0 flex-1 items-center justify-center px-12"
      >
        <Snowfall className="inset-0" />
        <div key={step} className="page-in relative flex w-full justify-center">
          {step === "welcome" && <DayStage />}
          {step === "account" && <PayoutStage dest={dest} />}
          {step === "pc" && (
            <ComputerStage
              hw={hw}
              gpu={gpu?.name}
              advice={hw ? t(`onb.pc.advice.${advice}`) : undefined}
              miners={wantsGpu ? ["srbminer", "lolminer", "xmrig"] : ["xmrig"]}
              installed={(k) => !!(k === "xmrig" ? live.miner : live[k]).path}
              ready={pcReady}
              job={installing ? job : null}
            />
          )}
          {step === "ready" && (
            <PlanStage
              c={draft}
              level={level}
              coin={dest?.coin ?? (wantsGpu ? "PRL" : "XMR")}
              text={describe(level)}
            />
          )}
        </div>
      </div>

      <aside className="flex w-[440px] shrink-0 flex-col border-l border-line bg-surface">
        <header
          onMouseDown={moveWindow}
          className="grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center px-5"
        >
          <div>
            {idx > 0 ? (
              <button
                type="button"
                aria-label={t("onb.back")}
                onClick={() => go(-1)}
                className="press -ml-2.5 grid size-10 place-items-center rounded-full text-muted transition-colors hover:bg-fill hover:text-fg"
              >
                <ChevronLeft className="size-5" aria-hidden />
              </button>
            ) : (
              setupLocal && (
                // Came from device management: back there without setting up mining.
                <button
                  type="button"
                  aria-label={t("onb.use.backToDevices")}
                  title={t("onb.use.backToDevices")}
                  onClick={() => setSetupLocal(false)}
                  className="press -ml-2.5 grid size-10 place-items-center rounded-full text-muted transition-colors hover:bg-fill hover:text-fg"
                >
                  <ChevronLeft className="size-5" aria-hidden />
                </button>
              )
            )}
          </div>
          <div
            role="img"
            aria-label={t("onb.step", { n: idx + 1, t: STEPS.length })}
            className="flex gap-1.5"
          >
            {STEPS.map((s, i) => (
              <span
                key={s}
                className={cx(
                  "h-1.5 rounded-full transition-[width,background-color] duration-300 ease-[var(--ease)]",
                  i === idx ? "w-6 bg-accent-solid" : i < idx ? "w-1.5 bg-accent" : "w-1.5 bg-bar",
                )}
              />
            ))}
          </div>
        </header>

        <div key={step} className="page-in flex min-h-0 flex-1 flex-col">
          {step === "welcome" && (
            <>
              <Body>
                <Logo className="mt-1 h-16 w-auto self-start" />
                <h1 className="font-display text-[34px] leading-[1.12] font-bold tracking-tight">
                  {t("onb.tagline")}
                </h1>
                <p className="text-sm leading-relaxed text-muted">{t("onb.tagline.note")}</p>
                <ul className="space-y-5 pt-1">
                  <Feature icon={Coins} name="coin" />
                  <Feature icon={TrendingUp} name="pays" />
                  <Feature icon={Monitor} name="fleet" />
                </ul>
              </Body>
              <Actions>
                <Main onClick={begin} disabled={saving}>
                  {t("onb.welcome.start")}
                </Main>
                <div className="flex gap-2">
                  {!setupLocal && (
                    <Other onClick={openDevices} disabled={saving}>
                      {t("onb.welcome.devices")}
                    </Other>
                  )}
                  <Other onClick={() => finish(true, true)} disabled={saving}>
                    {t("onb.welcome.demo")}
                  </Other>
                </div>
              </Actions>
            </>
          )}

          {step === "account" && (
            <>
              <Body title={t("onb.account.title")}>
                <PayoutChoice value={payoutText} onChange={setPayoutText} onDestination={setDest} />
              </Body>
              <Actions>
                <Main onClick={() => go(1)} disabled={!walletOk}>
                  {t("onb.next")}
                </Main>
                <Other onClick={() => (setPayoutText(""), go(1))} hidden={walletOk}>
                  {t("onb.ownLater")}
                </Other>
              </Actions>
            </>
          )}

          {step === "pc" && (
            <>
              <Body title={t("onb.pc.title")} sub={pcReady ? t("onb.pc.ready") : t("onb.pc.desc")}>
                <AntivirusCard before onSkip={() => setSkipDefender(true)} onRetry={retry} />
                <div className="divide-y divide-line rounded-2xl bg-fill">
                  <Row icon={Monitor} label={t("day.name")}>
                    <input
                      aria-label={t("day.name")}
                      className="w-40 bg-transparent text-right text-[15px] outline-none placeholder:text-muted"
                      value={draft.pool.worker}
                      maxLength={32}
                      spellCheck={false}
                      placeholder={
                        (info?.hostname ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 32) || "PC"
                      }
                      onChange={(e) => {
                        const worker = e.target.value.replace(/[^A-Za-z0-9]/g, "");
                        setDraft((d) => ({ ...d, pool: { ...d.pool, worker } }));
                      }}
                    />
                  </Row>
                  <Row icon={Zap} label={t("settings.price.short")} hint={t("onb.price.hint")}>
                    <NumberField
                      label={t("settings.price")}
                      prefix={
                        <CurrencyPicker
                          value={energy.currency}
                          onChange={(currency) => setEnergy({ currency })}
                          className="-mx-1.5 rounded-lg px-1.5 py-1 text-sm font-normal text-muted [&_svg]:size-3!"
                        />
                      }
                      suffix="/kWh"
                      placeholder="0,25"
                      value={energy.pricePerKwh}
                      onCommit={(pricePerKwh) => setEnergy({ pricePerKwh })}
                    />
                  </Row>
                </div>
                <p className="text-sm leading-relaxed text-muted">{t("onb.welcome.energy")}</p>
                {!pcReady && job?.error && job.error !== "blocked_by_antivirus" && (
                  <>
                    <JobProgress />
                    <Button variant="ghost" onClick={retry}>
                      {t("computer.retry")}
                    </Button>
                  </>
                )}
                <Collapsible className="text-sm">
                  <CollapsibleTrigger className="group flex cursor-pointer items-center gap-1 text-muted hover:text-fg">
                    {t("onb.pc.manual")}
                    <ChevronRight
                      className="size-4 transition-transform group-data-[state=open]:rotate-90"
                      aria-hidden
                    />
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div className="space-y-4 pt-3">
                      <MinerSetup kind="xmrig" />
                      {gpu && <MinerSetup kind="srbminer" />}
                      {gpu && <MinerSetup kind="lolminer" />}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </Body>
              <Actions>
                <Main onClick={() => go(1)} disabled={!pcReady}>
                  {t("onb.next")}
                </Main>
              </Actions>
            </>
          )}

          {step === "ready" && (
            <>
              <Body title={t("onb.ready.title")}>
                <button
                  type="button"
                  aria-label={`${t("onb.ready.payout")}, ${t("onb.ready.change")}`}
                  onClick={() => setStep("account")}
                  className="press group flex h-[62px] w-full items-center gap-3 rounded-2xl bg-fill pr-3 pl-3.5 text-left hover:bg-surface-3"
                >
                  {dest ? (
                    <CoinIcon
                      id={payoutCoin(payoutMode(dest.wallet), dest.wallet, dest.coin) ?? "BTC"}
                      size={32}
                    />
                  ) : (
                    <Wallet className="size-5 text-muted" strokeWidth={1.8} aria-hidden />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] leading-5 font-semibold">
                      {t("onb.ready.payout")}
                    </span>
                    <span className="block truncate text-sm text-muted">
                      {dest ? shortAddress(dest.wallet) : t("wallet.none")}
                    </span>
                  </span>
                  <ChevronRight
                    className="size-5 text-muted transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </button>
                <section>
                  <h2 id="power" className="mb-2 text-sm text-muted">
                    {t("day.mode")}
                  </h2>
                  <LevelPicker
                    value={level}
                    labelledBy="power"
                    describe={describe}
                    onPick={(preset) =>
                      setDraft((d) => ({
                        ...d,
                        performance: { ...d.performance, preset, gpuPreset: preset },
                      }))
                    }
                  />
                </section>
                <section>
                  <h2 className="mb-2 text-sm text-muted">{t("day.when")}</h2>
                  <Rules c={draft} save={setDraft} />
                </section>
              </Body>
              <Actions>
                {walletOk ? (
                  <>
                    <div className="flex">
                      <RunButton
                        active={false}
                        busy={saving}
                        disabled={saving || !live.miner.path}
                        label={t("onb.ready.start")}
                        onClick={() => finish(true)}
                      />
                    </div>
                    <Other onClick={() => finish(false)} disabled={saving}>
                      {t("onb.ready.later")}
                    </Other>
                  </>
                ) : (
                  <Main onClick={() => finish(false)} disabled={saving}>
                    {t("onb.ready.open")}
                  </Main>
                )}
              </Actions>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

/** The step's text and controls; its buttons stay in place under it. */
function Body({ title, sub, children }: { title?: string; sub?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-8 pt-3 pb-4">
      {title && (
        <div>
          <h1 className="font-display text-[28px] leading-tight font-bold tracking-tight">
            {title}
          </h1>
          {sub && <p className="mt-1.5 text-[15px] leading-relaxed text-muted">{sub}</p>}
        </div>
      )}
      {children}
    </div>
  );
}

const Actions = ({ children }: { children: ReactNode }) => (
  <div className="flex shrink-0 flex-col gap-2 px-8 pt-2 pb-7">{children}</div>
);

type Press = {
  onClick: () => void;
  disabled?: boolean;
  hidden?: boolean;
  children: string;
};
/** The step's main action, as tall and round as Home's Start. */
const Main = ({ children, ...props }: Press) => (
  <button
    type="button"
    {...props}
    className="press run-start h-[52px] w-full rounded-2xl bg-accent-solid px-4 text-[15px] font-semibold text-accent-fg disabled:opacity-40"
  >
    {children}
  </button>
);
/** Its place is kept when `hidden`: nothing above it moves. */
const Other = ({ children, hidden, ...props }: Press) => (
  <button
    type="button"
    {...props}
    className={cx(
      "press h-11 min-w-0 flex-1 basis-11 truncate rounded-2xl bg-fill px-3 text-sm font-semibold hover:bg-surface-3 disabled:opacity-40",
      hidden && "invisible",
    )}
  >
    {children}
  </button>
);

/** A row like the rules': icon, name, control. */
function Row({
  icon: Icon,
  label,
  hint,
  children,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-[62px] items-center gap-3 pr-3 pl-3.5">
      <Icon className="size-5 shrink-0 text-muted" strokeWidth={1.8} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] leading-5 font-semibold">{label}</p>
        {hint && <p className="text-sm text-muted">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function Feature({ icon: Icon, name }: { icon: LucideIcon; name: "coin" | "pays" | "fleet" }) {
  const t = useT();
  return (
    <li className="flex items-start gap-4">
      <Icon className="mt-0.5 size-6 shrink-0 text-accent" strokeWidth={1.7} aria-hidden />
      <div>
        <p className="text-[15px] font-semibold">{t(`onb.feature.${name}`)}</p>
        <p className="mt-0.5 text-sm leading-snug text-muted">{t(`onb.feature.${name}.body`)}</p>
      </div>
    </li>
  );
}
