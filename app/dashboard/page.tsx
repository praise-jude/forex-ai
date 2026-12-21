import Link from "next/link";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { KillSwitchControl } from "@/components/dashboard/KillSwitchControl";
import { EmergencyStopControl } from "@/components/dashboard/EmergencyStopControl";
import { AutopilotLockControl } from "@/components/dashboard/AutopilotLockControl";
import { ConnectionStatus } from "@/components/dashboard/ConnectionStatus";
import { DegradedModeBanner } from "@/components/dashboard/DegradedModeBanner";
import { SystemAlertBell } from "@/components/dashboard/SystemAlertBell";
import { WhyNoTradeButton } from "@/components/dashboard/WhyNoTradeButton";
import { HowToUseButton } from "@/components/dashboard/HowToUseButton";
import { EngineModeControl } from "@/components/dashboard/EngineModeControl";
import { ExecutionPolicyControl } from "@/components/dashboard/ExecutionPolicyControl";
import { RiskSettingControl } from "@/components/dashboard/RiskSettingControl";
import { SameBetGuardControl } from "@/components/dashboard/SameBetGuardControl";
import { ParityCard } from "@/components/dashboard/ParityCard";
import { GrowthLadderControl } from "@/components/dashboard/GrowthLadderControl";
import { LondonStopControl } from "@/components/dashboard/LondonStopControl";
import { LondonTrendControl } from "@/components/dashboard/LondonTrendControl";
import { Breakout4hControl } from "@/components/dashboard/Breakout4hControl";
import { EngineSwitchControl } from "@/components/dashboard/EngineSwitchControl";
import { ProtectionControl } from "@/components/dashboard/ProtectionControl";
import { DemoShadowControl } from "@/components/dashboard/DemoShadowControl";
import { TokyoBreakoutControl } from "@/components/dashboard/TokyoBreakoutControl";
import { ProfitGuardControl } from "@/components/dashboard/ProfitGuardControl";
import { EngineTogglesControl } from "@/components/dashboard/EngineTogglesControl";
import { MaintenanceControl } from "@/components/dashboard/MaintenanceControl";
import { DisclaimerFooter } from "@/components/dashboard/DisclaimerFooter";

export default function DashboardPage() {
  return (
    <main className="min-h-dvh bg-zinc-950 text-zinc-100">
      <DegradedModeBanner />
      <header className="flex flex-col gap-3 border-b border-white/10 px-4 py-4 sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-lg font-semibold">Forex AI &mdash; Autopilot</h1>
            <p className="text-sm text-zinc-500">
              Confirmation Mode (default): every trade is proposed, never placed, until you explicitly approve it &middot;
              DEMO/LIVE modes auto-execute confirmed signals with no click &middot; manual approval always targets the account
              matching the current mode
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-4">
            <Link href="/chat" className="rounded-md border border-white/10 bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-700">
              JUDE Chat
            </Link>
            <Link href="/journal" className="rounded-md border border-white/10 bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-700">
              Journal
            </Link>
            <Link href="/calendar" className="rounded-md border border-white/10 bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-700">
              Calendar
            </Link>
            <Link href="/backtest" className="rounded-md border border-white/10 bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-700">
              Backtest
            </Link>
            <Link href="/admin/customers" className="rounded-md border border-white/10 bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-700">
              Customers
            </Link>
            <Link href="/settings" className="rounded-md border border-white/10 bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-700">
              Settings
            </Link>
            <Link href="/download" className="rounded-md border border-white/10 bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-700">
              Android app
            </Link>
            <HowToUseButton />
            <WhyNoTradeButton />
            <SystemAlertBell />
            <ConnectionStatus />
            <KillSwitchControl />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <EngineModeControl />
          <AutopilotLockControl />
          <ExecutionPolicyControl />
          <RiskSettingControl />
          <SameBetGuardControl />
          <TokyoBreakoutControl />
          <GrowthLadderControl />
          <LondonStopControl />
          <LondonTrendControl />
          <Breakout4hControl />
          <EngineSwitchControl engine="smc" />
          <EngineSwitchControl engine="mean_reversion" />
          <EngineSwitchControl engine="trend_continuation" />
          <ProtectionControl protection="one_per_pair" />
          <ProtectionControl protection="weekly_limit" />
          <ProtectionControl protection="failed_breakout_cooldown" />
          <DemoShadowControl />
          <ProfitGuardControl />
          <EngineTogglesControl />
          <MaintenanceControl />
          <EmergencyStopControl />
        </div>
      </header>
      <div className="px-3 pt-3 sm:px-5">
        <ParityCard />
      </div>
      <Dashboard />
      <DisclaimerFooter />
    </main>
  );
}
