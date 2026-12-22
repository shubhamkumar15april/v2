"use client";

import { useEffect, useState } from "react";
import { type WeeklyAttendanceDay } from "../../components/command-center";
import { formatTime } from "@/shared/lib/format";

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function formatRelativeMinutes(iso: string, nowMs: number | null): string {
  if (nowMs === null) return formatTime(iso);
  const diffMs = Math.max(0, nowMs - new Date(iso).getTime());
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

export function useHydratedNowMs(): number | null {
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setNowMs(Date.now()), 0);
    return () => window.clearTimeout(id);
  }, []);
  return nowMs;
}

export function buildWeeklyAttendance(series: { day: string; count: number }[]): WeeklyAttendanceDay[] {
  const cur = [0, 0, 0, 0, 0, 0, 0];
  const prev = [0, 0, 0, 0, 0, 0, 0];
  const ordered = [...series].sort((a, b) => a.day.localeCompare(b.day));
  const recent = ordered.slice(-14);
  const split = Math.max(0, recent.length - 7);
  recent.forEach((pt, idx) => {
    const d = new Date(`${pt.day}T00:00:00Z`);
    const weekday = (d.getUTCDay() + 6) % 7;
    if (idx >= split) {
      cur[weekday] = (cur[weekday] ?? 0) + pt.count;
    } else {
      prev[weekday] = (prev[weekday] ?? 0) + pt.count;
    }
  });
  return WEEKDAYS.map((dayLabel, i) => ({
    dayLabel,
    current: cur[i] ?? 0,
    previous: prev[i] ?? 0,
  }));
}
