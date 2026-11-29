"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { commuteMinutesLeft, commuteProgress, hhmm, useCommute, type Commute } from "@/lib/commute";

/**
 * «Onderweg naar huis» (Home Assistant → Pi → app, zie `src/lib/commute.ts`), canvas «Onderweg naar huis» A · Blauw
 * signaal (https://claude.ai/artifact/Gda6P6bJDjV7u8NMLSZKDa): vol blauw verloop, profielfoto met geel autootje,
 * pulserend bolletje «ONDERWEG NAAR HUIS», grote «thuis rond 20:10» en een weg waarop de auto naar het gele huisje
 * schuift (ook op de agendategel). Thuis = groen «Kristof is thuis». Kleuren `--commute-*`: in beide thema's gelijk.
 * `CommuteBanner` = brede kaart (startpagina, tablet-dashboard), `CommuteLaneTile` = tegel in de agendarij.
 */

function CarGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M6.2 6.6A2.5 2.5 0 0 1 8.5 5h7a2.5 2.5 0 0 1 2.3 1.6L19.2 10H20a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1a2 2 0 0 1-4 0H9a2 2 0 0 1-4 0H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1h.8l1.4-3.4ZM7 10h10l-1.1-2.7a.8.8 0 0 0-.7-.5H8.8a.8.8 0 0 0-.7.5L7 10Z" />
    </svg>
  );
}

function HouseGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M11.3 3.3a1 1 0 0 1 1.4 0l8 7.5a1 1 0 0 1-.7 1.7H19v7a1.5 1.5 0 0 1-1.5 1.5H14v-5h-4v5H6.5A1.5 1.5 0 0 1 5 19.5v-7H4a1 1 0 0 1-.7-1.7l8-7.5Z" />
    </svg>
  );
}

const SURFACE = {
  away: "[background-image:linear-gradient(135deg,var(--commute-from)_0%,var(--commute-mid)_45%,var(--commute-to)_100%)] shadow-[0_18px_36px_-18px_var(--commute-to)]",
  home: "[background-image:linear-gradient(135deg,var(--commute-home-from)_0%,var(--commute-home-to)_100%)] shadow-[0_18px_36px_-18px_var(--commute-home-to)]",
};

/** Pulserend wit bolletje zolang iemand onderweg is (stil bij «verminderde beweging»). */
function LiveDot() {
  return (
    <span aria-hidden className="relative flex size-2 shrink-0">
      <span className="absolute inset-0 rounded-full bg-fixed-white/70 motion-safe:animate-ping" />
      <span className="relative size-2 rounded-full bg-fixed-white" />
    </span>
  );
}

function CommuteAvatar({ photo, name, size, home }: { photo: string | null; name: string; size: number; home: boolean }) {
  const badge = Math.round(size * 0.42);
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- profielfoto (data-URL)
        <img src={photo} alt="" className="size-full rounded-full object-cover shadow-[0_0_0_3px_#fff]" />
      ) : (
        <span className="flex size-full items-center justify-center rounded-full bg-fixed-white/20 text-xl font-extrabold text-fixed-white shadow-[0_0_0_3px_#fff]">
          {name.charAt(0)}
        </span>
      )}
      <span
        className={cn(
          "absolute -bottom-1 -right-1.5 flex items-center justify-center rounded-full bg-[var(--commute-accent)]",
          home ? "text-[var(--commute-home-to)] shadow-[0_0_0_3px_var(--commute-home-to)]" : "text-[var(--commute-to)] shadow-[0_0_0_3px_var(--commute-mid)]",
        )}
        style={{ width: badge, height: badge }}
      >
        {home ? <HouseGlyph className="size-[58%]" /> : <CarGlyph className="size-[64%]" />}
      </span>
    </span>
  );
}

/** Gestippelde weg naar het gele huisje; de auto schuift mee met de verstreken tijd. */
function CommuteRoad({ progress, home, compact = false }: { progress: number | null; home: boolean; compact?: boolean }) {
  const p = home ? 1 : (progress ?? 0.04);
  const knob = compact ? "size-7" : "size-9";
  return (
    <div className={cn("flex items-center", compact ? "gap-1.5" : "gap-2.5")} aria-hidden>
      {compact ? null : <span className="size-2.5 shrink-0 rounded-full bg-fixed-white/60" />}
      <span
        className={cn(
          "relative flex-1 rounded-full [background-image:repeating-linear-gradient(90deg,rgba(255,255,255,0.35)_0_10px,rgba(255,255,255,0.12)_10px_18px)]",
          compact ? "h-1.5" : "h-2",
        )}
      >
        <span className="absolute inset-y-0 left-0 rounded-full bg-fixed-white transition-[width] duration-700" style={{ width: `${p * 100}%` }} />
        {home ? null : (
          <span
            className={cn(
              "absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-fixed-white text-[var(--commute-mid)] shadow-[0_6px_14px_rgba(16,17,48,0.3)] transition-[left] duration-700",
              knob,
            )}
            style={{ left: `${Math.max(compact ? 0.14 : 0.06, Math.min(compact ? 0.86 : 0.94, p)) * 100}%` }}
          >
            <CarGlyph className={compact ? "size-[18px]" : "size-[22px]"} />
          </span>
        )}
      </span>
      <span className={cn("flex shrink-0 items-center justify-center rounded-full bg-[var(--commute-accent)]", knob, home ? "text-[var(--commute-home-to)]" : "text-[var(--commute-to)]")}>
        <HouseGlyph className={compact ? "size-4" : "size-[18px]"} />
      </span>
    </div>
  );
}

function texts(c: Commute, now: number, name: string) {
  const home = c.state === "thuis";
  const left = commuteMinutesLeft(c, now);
  const late = !home && c.eta !== null && now > c.eta;
  return {
    home,
    label: home ? "THUIS" : "ONDERWEG NAAR HUIS",
    title: home ? `${name} is thuis` : `${name} komt naar huis`,
    a11y: home ? `${name} is thuis sinds ${hhmm(c.at)}` : c.eta !== null ? `${name} is thuis rond ${hhmm(c.eta)}` : `${name} is onderweg naar huis`,
    timeLabel: home ? "aangekomen" : "thuis rond",
    time: home ? hhmm(c.at) : c.eta !== null ? hhmm(c.eta) : "…",
    sub: home
      ? c.from ? `Terug van ${c.from}` : null
      : [
          c.from ? `Vertrokken in ${c.from}${c.departedAt ? ` om ${hhmm(c.departedAt)}` : ""}` : null,
          late ? "bijna thuis" : left !== null ? `nog ${left} min` : null,
        ]
          .filter(Boolean)
          .join(" · "),
    short: home ? "is thuis" : late ? "bijna thuis" : left !== null ? `nog ${left} min` : "onderweg",
  };
}

type ViewProps = { commute: Commute; now: number; photo: string | null; name: string };

/** Brede kaart: startpagina (gsm) en tablet-dashboard. */
export function CommuteBanner({ className }: { className?: string }) {
  const data = useCommute();
  return data.commute ? <CommuteBannerView {...data} commute={data.commute} className={className} /> : null;
}

export function CommuteBannerView({ commute, now, photo, name, className }: ViewProps & { className?: string }) {
  const t = texts(commute, now, name);
  return (
    <section
      aria-label={t.a11y}
      aria-live="polite"
      className={cn("flex flex-col gap-4 rounded-[24px] px-5 pb-4 pt-4 text-fixed-white lg:px-6 lg:pt-5", SURFACE[t.home ? "home" : "away"], className)}
    >
      <div className="flex items-center gap-3.5 lg:gap-[18px]">
        <span className="max-lg:hidden">
          <CommuteAvatar photo={photo} name={name} size={76} home={t.home} />
        </span>
        <span className="lg:hidden">
          <CommuteAvatar photo={photo} name={name} size={56} home={t.home} />
        </span>
        <div className="min-w-0 flex-1">
          <span className="inline-flex h-[26px] items-center gap-2 rounded-pill bg-fixed-white/20 px-3 text-[11.5px] font-extrabold tracking-[0.06em]">
            {t.home ? null : <LiveDot />}
            {t.label}
          </span>
          <span className="mt-1.5 block truncate text-xl font-extrabold tracking-[-0.01em] lg:mt-2 lg:text-[26px] lg:leading-8">{t.title}</span>
          {t.sub ? <span className="block truncate text-[13px] text-fixed-white/85 lg:text-sm">{t.sub}</span> : null}
        </div>
        <span className="shrink-0 text-right">
          <span className="block text-xs font-semibold text-fixed-white/80 lg:text-[13px]">{t.timeLabel}</span>
          <span className="block text-[38px] font-extrabold tabular-nums leading-none tracking-[-0.03em] lg:text-[56px]">{t.time}</span>
        </span>
      </div>
      <CommuteRoad progress={commuteProgress(commute, now)} home={t.home} />
    </section>
  );
}

/** Tegel in de agendarij, zelfde maat als een afspraak; staat bij vandaag naast het eten. */
export function CommuteLaneTile() {
  const data = useCommute();
  return data.commute ? <CommuteLaneTileView {...data} commute={data.commute} /> : null;
}

export function CommuteLaneTileView({ commute, now, photo, name }: ViewProps) {
  const t = texts(commute, now, name);
  return (
    <article
      aria-label={t.a11y}
      className={cn(
        "relative flex h-[190px] w-[150px] flex-none snap-start flex-col rounded-[26px] p-3.5 text-fixed-white lg:h-[230px] lg:w-[220px] lg:p-4",
        SURFACE[t.home ? "home" : "away"],
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-extrabold tracking-[0.06em] lg:text-[11px]">
          {t.home ? null : <LiveDot />}
          {t.home ? "THUIS" : "ONDERWEG"}
        </span>
        <span className="max-lg:hidden">
          <CommuteAvatar photo={photo} name={name} size={52} home={t.home} />
        </span>
        <span className="lg:hidden">
          <CommuteAvatar photo={photo} name={name} size={40} home={t.home} />
        </span>
      </div>
      <span className="text-[11px] font-semibold text-fixed-white/80 lg:text-xs">{t.timeLabel}</span>
      <span className="block text-[32px] font-extrabold tabular-nums leading-none tracking-[-0.03em] lg:text-[44px]">{t.time}</span>
      <span className="mt-auto">
        <span className="block truncate text-[13.5px] font-extrabold lg:text-[15px]">
          {name} · {t.short}
        </span>
        <span className="mt-2 block">
          <CommuteRoad progress={commuteProgress(commute, now)} home={t.home} compact />
        </span>
      </span>
    </article>
  );
}
