"use client";

import { useState } from "react";
import { CHANNELS, monthDays, nextMonth, studioDay, studioTime, type Plan } from "@/lib/social";
import w from "./workspace.module.css";
import s from "./social.module.css";

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const when = (plan: Plan) => (plan.status === "posted" ? plan.postedAt : plan.plannedAt);
const dayName = (day: string) => new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
export const planState = (plan: Plan, now = Date.now()) =>
  plan.status === "posted"
    ? { label: "Posted", tone: "open" }
    : !plan.live
      ? { label: "Page not public", tone: "closed" }
      : plan.changed
        ? { label: "Approve again", tone: "attention" }
        : plan.status === "draft"
          ? { label: "Draft", tone: "attention" }
          : plan.plannedAt && Date.parse(plan.plannedAt) <= now
            ? { label: "Ready to post", tone: "attention" }
            : { label: "Approved", tone: "open" };

/** A month of posts. Dragging a post to another day keeps its time. The editor does the same without a mouse. */
export default function PostCalendar({ plans, open, move, canMove }: {
  plans: Plan[];
  open: (plan: Plan) => void;
  move: (plan: Plan, local: string) => void;
  canMove: (plan: Plan) => boolean;
}) {
  const today = studioDay(new Date());
  const [month, setMonth] = useState(today.slice(0, 7));
  const [over, setOver] = useState("");
  const days = monthDays(month);
  const dated = plans.filter((plan) => when(plan)).sort((a, b) => when(a)!.localeCompare(when(b)!));
  const waiting = plans.filter((plan) => !when(plan));
  const chip = (plan: Plan) => {
    const state = planState(plan);
    const at = when(plan);
    const time = at ? new Date(at).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }) : "No time yet";
    const inside = (
      <>
        <small>
          {time} · {CHANNELS[plan.channel]}
        </small>
        <b>{plan.title}</b>
        <i>{state.label}</i>
      </>
    );
    return plan.status === "posted" ? (
      <a key={plan.id} className={s.chip} data-tone={state.tone} href={plan.postUrl!} target="_blank" rel="noopener noreferrer">
        {inside}
      </a>
    ) : (
      <button
        key={plan.id}
        type="button"
        className={s.chip}
        data-tone={state.tone}
        draggable={canMove(plan)}
        onDragStart={(event) => {
          event.dataTransfer.setData("text/plain", plan.id);
          event.dataTransfer.effectAllowed = "move";
        }}
        onClick={() => open(plan)}
      >
        {inside}
      </button>
    );
  };
  return (
    <section className={w.panel} aria-labelledby="post-calendar">
      <div className={w.recordTitle}>
        <h2 id="post-calendar">{new Date(month + "-01T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" })}</h2>
        <div className={w.wrap}>
          <button type="button" className="button secondary" onClick={() => setMonth(nextMonth(month, -1))}>
            Previous month
          </button>
          {month !== today.slice(0, 7) && (
            <button type="button" className="button secondary" onClick={() => setMonth(today.slice(0, 7))}>
              This month
            </button>
          )}
          <button type="button" className="button secondary" onClick={() => setMonth(nextMonth(month, 1))}>
            Next month
          </button>
        </div>
      </div>
      <div className={s.week} aria-hidden="true">
        {weekdays.map((name) => (
          <span key={name}>{name.slice(0, 3)}</span>
        ))}
      </div>
      <ol className={s.month}>
        {days.map((day) => {
          const items = dated.filter((plan) => studioDay(when(plan)!) === day);
          return (
            <li
              key={day}
              data-other={day.slice(0, 7) !== month}
              data-today={day === today}
              data-empty={!items.length}
              data-over={over === day}
              onDragOver={(event) => {
                event.preventDefault();
                if (over !== day) setOver(day);
              }}
              onDragLeave={() => setOver("")}
              onDrop={(event) => {
                event.preventDefault();
                setOver("");
                const plan = plans.find((candidate) => candidate.id === event.dataTransfer.getData("text/plain"));
                if (plan && canMove(plan)) move(plan, day + "T" + (plan.plannedAt ? studioTime(plan.plannedAt).slice(11) : "10:00"));
              }}
            >
              <time dateTime={day}>
                <span className={s.short}>{Number(day.slice(8))}</span>
                <span className={s.long}>{dayName(day)}</span>
              </time>
              {items.map(chip)}
            </li>
          );
        })}
      </ol>
      {!dated.some((plan) => studioDay(when(plan)!).startsWith(month)) && <p className={w.empty}>Nothing is planned this month.</p>}
      {waiting.length > 0 && (
        <>
          <h3 className={s.waitingTitle}>No time yet</h3>
          <div className={s.waiting}>{waiting.map(chip)}</div>
        </>
      )}
    </section>
  );
}
