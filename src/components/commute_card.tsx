"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { commuteMinutesLeft, commuteProgress, hhmm, useCommute, type Commute } from "@/lib/commute";

/**
 * «Onderweg naar huis» (Home Assistant → Pi → app, zie `src/lib/commute.ts`): profielfoto met een autootje,
 * «thuis rond 18:25» en een weg waarop de auto mee opschuift tot aan het huisje.
 * `CommuteBanner` = brede kaart (startpagina, tablet-dashboard), `CommuteLaneTile` = tegel in de agendarij.
 * Niets onderweg (of langer dan 20 min thuis) = niets getoond.
 */

function CarGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M6.2 6.6A2.5 2.5 0 0 1 8.5 5h7a2.5 2.5 0 0 1 2.3 1.6L19.2 10H20a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1a2 2 0 0 1-4 0H9a2 2 0 0 1-4 0H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1h.8l1.4-3.4ZM7 10h10l-1.1-2.7a.8.8 0 0 0-.7-.5H8.8a.8.8 0 0 0-.7.5L7 10Zm-.5 4.6a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2Zm11 0a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2Z" />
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

function CommuteAvatar({ photo, name, size, home }: { photo: string | null; name: string; size: number; home: boolean }) {
  const badge = Math.round(size * 0.46);
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- profielfoto (data-URL)
        <img src={photo} alt="" className="size-full rounded-full object-cover shadow-[0_0_0_3px_var(--white)]" />
      ) : (
        <span className="flex size-full items-center justify-center rounded-full bg-[var(--blue-100)] text-lg font-extrabold text-[var(--blue-600)] shadow-[0_0_0_3px_var(--white)]">
          {name.charAt(0)}
        </span>
      )}
      <span
        className={cn(
          "absolute -bottom-1 -right-1.5 flex items-center justify-center rounded-full text-fixed-white shadow-[0_0_0_2.5px_var(--white)]",
          home ? "bg-[var(--success-soft-fg)]" : "bg-[var(--blue-500)]",
        )}
        style={{ width: badge, height: badge }}
      >
        {home ? <HouseGlyph className="size-[62%]" /> : <CarGlyph className="size-[66%]" />}
      </span>
    </span>
  );
}

/** Weg van vertrek naar huis; de auto schuift mee met de verstreken tijd. */
function CommuteRoad({ progress, home, compact = false }: { progress: number | null; home: boolean; compact?: boolean }) {
  const p = home ? 1 : (progress ?? 0.04);
  return (
    <div className={cn("relative flex items-center", compact ? "h-6" : "h-8")} aria-hidden>
      <span className="size-2 shrink-0 rounded-full bg-[var(--blue-300)]" />
      <span className="relative mx-1.5 h-[5px] flex-1 rounded-full bg-[var(--blue-50)] [background-image:repeating-linear-gradient(90deg,var(--blue-100)_0_8px,transparent_8px_14px)]">
        <span className="absolute inset-y-0 left-0 rounded-full bg-[var(--blue-500)] transition-[width] duration-700" style={{ width: `${p * 100}%` }} />
        <span
          className={cn(
            "absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--white)] text-[var(--blue-500)] shadow-[0_2px_6px_rgba(16,17,48,0.18)] transition-[left] duration-700",
            compact ? "size-6" : "size-7",
            home && "opacity-0",
          )}
          style={{ left: `${p * 100}%` }}
        >
          <CarGlyph className={compact ? "size-4" : "size-[18px]"} />
        </span>
      </span>
      <span
        className={cn(
          "flex shrink-0 items-center justify-center rounded-full",
          compact ? "size-6" : "size-7",
          home ? "bg-[var(--success-soft-fg)] text-fixed-white" : "bg-[var(--success-soft-bg)] text-[var(--success-soft-fg)]",
        )}
      >
        <HouseGlyph className={compact ? "size-3.5" : "size-4"} />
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
          late ? "bijna thuis" : left !== null ? `nog ${left} min` : null,
          c.from ? `vertrokken${c.departedAt ? ` om ${hhmm(c.departedAt)}` : ""} in ${c.from}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
    short: home ? "Is thuis" : late ? "Bijna thuis" : left !== null ? `Nog ${left} min` : "Onderweg",
  };
}

/** Brede kaart: startpagina (gsm) en tablet-dashboard. */
export function CommuteBanner({ className }: { className?: string }) {
  const data = useCommute();
  return data.commute ? <CommuteBannerView {...data} commute={data.commute} className={className} /> : null;
}

type ViewProps = { commute: Commute; now: number; photo: string | null; name: string };

export function CommuteBannerView({ commute, now, photo, name, className }: ViewProps & { className?: string }) {
  const t = texts(commute, now, name);
  return (
    <section
      aria-label={t.a11y}
      aria-live="polite"
      className={cn(
        "flex flex-col gap-2.5 rounded-[20px] bg-[var(--white)] px-4 pb-3 pt-3.5 shadow-[0_1px_2px_rgba(16,17,48,0.04)] [background-image:linear-gradient(135deg,var(--blue-25)_0%,transparent_70%)]",
        className,
      )}
    >
      <div className="flex items-center gap-3.5">
        <CommuteAvatar photo={photo} name={name} size={52} home={t.home} />
        <div className="min-w-0 flex-1">
          <span className={cn("block text-[11px] font-extrabold tracking-[0.06em]", t.home ? "text-[var(--success-soft-fg)]" : "text-[var(--blue-500)]")}>{t.label}</span>
          <span className="block truncate text-[17px] font-extrabold leading-6 tracking-[-0.01em] text-text-primary">{t.title}</span>
          {t.sub ? <span className="block truncate text-[13px] text-[var(--text-secondary)]">{t.sub}</span> : null}
        </div>
        <span className="shrink-0 text-right">
          <span className="mb-1 block text-[11px] font-bold text-[var(--text-tertiary)]">{t.timeLabel}</span>
          <span className={cn("block text-[26px] font-extrabold tabular-nums leading-none tracking-[-0.02em]", t.home ? "text-[var(--success-soft-fg)]" : "text-[var(--blue-600)]")}>{t.time}</span>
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
      className="relative flex h-[190px] w-[150px] flex-none snap-start flex-col rounded-[26px] bg-[var(--white)] p-3.5 shadow-[inset_0_0_0_1px_var(--border-subtle)] [background-image:linear-gradient(170deg,var(--blue-50)_0%,transparent_75%)] lg:h-[230px] lg:w-[220px] lg:p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <span className={cn("text-[11px] font-extrabold tracking-[0.06em]", t.home ? "text-[var(--success-soft-fg)]" : "text-[var(--text-secondary)]")}>
          {t.home ? "THUIS" : "THUIS ROND"}
        </span>
        <CommuteAvatar photo={photo} name={name} size={40} home={t.home} />
      </div>
      <span className={cn("-mt-3 block text-[24px] font-extrabold tabular-nums tracking-[-0.02em] lg:-mt-2 lg:text-[28px]", t.home ? "text-[var(--success-soft-fg)]" : "text-[var(--blue-600)]")}>{t.time}</span>
      <span className="mt-auto">
        <span className="line-clamp-1 text-[14.5px] font-extrabold leading-[1.2] text-text-primary lg:text-base">{name}</span>
        <span className="block text-[12px] text-[var(--text-secondary)] lg:text-[12.5px]">{t.short}</span>
        <span className="mt-1.5 block">
          <CommuteRoad progress={commuteProgress(commute, now)} home={t.home} compact />
        </span>
      </span>
    </article>
  );
}
