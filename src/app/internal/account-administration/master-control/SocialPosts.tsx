"use client";

import { useCallback, useEffect, useState } from "react";
import { PROPERTIES } from "@/lib/editorial";
import {
  CHANNELS,
  calendarFile,
  fromStudioTime,
  postChecks,
  showTime,
  xPart,
  type Channel,
  type Plan,
  type Plans,
  type Postable,
  type Social,
  type SocialPost,
} from "@/lib/social";
import PostCalendar, { planState } from "./PostCalendar";
import PostEditor, { type Request, type Send } from "./PostEditor";
import s from "./workspace.module.css";
import c from "./social.module.css";

type Data = Social & Plans;
const channels = Object.keys(CHANNELS) as Channel[];
const about = (post: { release: string | null; itemId: string | null }, item: Postable) =>
  item.kind === "release" ? post.release === item.id : post.itemId === item.id;

function When({ value }: { value: string }) {
  return (
    <time dateTime={value}>
      {new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
    </time>
  );
}

function PostRows({ posts, items, plans, origin, canPost, busy, remove }: {
  posts: SocialPost[];
  items: Postable[];
  plans: Plan[];
  origin: string;
  canPost: boolean;
  busy: boolean;
  remove: (post: SocialPost) => void;
}) {
  return (
    <ul className={s.records}>
      {posts.map((post) => {
        const item = items.find((candidate) => about(post, candidate));
        const plan = plans.find((candidate) => candidate.postId === post.id);
        return (
          <li key={post.id}>
            <div className={s.recordTitle}>
              <div>
                <h3>{post.title}</h3>
                <p>
                  {CHANNELS[post.channel]} · Saved <When value={post.postedAt} />
                </p>
                {!post.removedAt && !post.live && (
                  <p>This page is no longer public. Delete the post on {CHANNELS[post.channel]}, then mark it as removed.</p>
                )}
                {!post.removedAt && post.live && item?.revision && post.revision !== item.revision && (
                  <p>The story has changed since this post. Check that the post is still right.</p>
                )}
              </div>
              <span
                className="account-status-label"
                data-state={post.removedAt ? undefined : post.live ? "open" : "attention"}
              >
                {post.removedAt ? "Removed" : post.live ? "Posted" : "Needs removing"}
              </span>
            </div>
            {!post.removedAt && (
              <div className={s.wrap}>
                <a className="button secondary" href={post.url} target="_blank" rel="noopener noreferrer">
                  Open the {CHANNELS[post.channel]} post
                </a>
                {post.channel === "x" &&
                  post.live &&
                  item &&
                  plan?.parts.slice(1).map((_, index) => (
                    <a key={index} className="button secondary" href={xPart(plan, index + 1, origin + item.path, post.url)} target="_blank" rel="noopener noreferrer">
                      Open reply {index + 1} on X
                    </a>
                  ))}
                {canPost && (
                  <button className="button secondary" disabled={busy} onClick={() => remove(post)}>
                    Mark as removed
                  </button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Posting stays by hand. This page prepares the words, plans the time and records the result. */
export default function SocialPosts({ request, grants, initial }: {
  request: Request;
  grants: Record<string, string[]>;
  initial?: string;
}) {
  const [data, setData] = useState<Data>();
  const [selected, setSelected] = useState<{ item: string; channel: Channel } | undefined>(initial ? { item: initial, channel: "x" } : undefined);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      setData(await request<Data>({ action: "social" }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Posts are unavailable. Try again.");
    } finally {
      setBusy(false);
    }
  }, [request]);
  useEffect(() => {
    void load();
  }, [load]);

  const change = useCallback(
    async (body: object) => {
      const result = await request<Data>({}, { ...body, requestId: crypto.randomUUID() });
      setData(result);
      return result;
    },
    [request],
  );
  // Saving words never blocks typing. Everything else waits its turn.
  const send = useCallback<Send>(
    async (body) => {
      const quiet = body.action === "plan_save";
      if (!quiet) setBusy(true);
      try {
        return (await change(body)).plans.find((plan) => plan.id === body.id);
      } finally {
        if (!quiet) setBusy(false);
      }
    },
    [change],
  );
  const failed = (cause: unknown) => setError(cause instanceof Error ? cause.message : "Not saved. Try again.");
  function remove(post: SocialPost) {
    setBusy(true);
    setMessage("");
    setError("");
    change({ action: "remove_post", id: post.id })
      .then(() => setMessage("Marked as removed. This only updates the record. Delete the post itself on " + CHANNELS[post.channel] + "."))
      .catch(failed)
      .finally(() => setBusy(false));
  }
  function open(item: string, channel: Channel) {
    setMessage("");
    setSelected({ item, channel });
  }
  function move(plan: Plan, local: string) {
    const at = fromStudioTime(local);
    if (!at) return;
    setError("");
    send({ action: "plan_time", id: plan.id, version: plan.version, plannedAt: at })
      .then(() => setMessage(`Moved to ${showTime(at)}, Austin time.`))
      .catch(failed);
  }

  const everywhere = Object.values(grants).some((list) => list.includes("publish"));
  const may = (property: string | null, need: string) =>
    property ? Boolean(grants[property]?.some((grant) => grant === need || grant === "publish")) : Object.values(grants).some((list) => list.includes(need) || list.includes("publish"));
  const item = data?.items.find((candidate) => candidate.id === selected?.item);
  const stale = data?.posts.filter((post) => !post.removedAt && !post.live) ?? [];
  const rest = data?.posts.filter((post) => post.removedAt || post.live) ?? [];
  const active = data?.plans.filter((plan) => plan.status !== "posted") ?? [];
  const due = active.filter((plan) => plan.status === "approved" && plan.live && !plan.changed && plan.plannedAt && Date.parse(plan.plannedAt) <= Date.now());
  const reminders = active.filter((plan) => plan.plannedAt && Date.parse(plan.plannedAt) > Date.now());
  const pathOf = (plan: Plan) => data?.items.find((candidate) => about(plan, candidate));
  function saveCalendar() {
    const file = calendarFile(reminders, (plan) => {
      const found = pathOf(plan);
      return found && data!.origin + found.path;
    });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([file], { type: "text/calendar;charset=utf-8" }));
    link.download = "cryptic-design-posts.ics";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    setMessage("Saved to your downloads. Open it to add the reminders to your calendar.");
  }

  const list = (kind: Postable["kind"], title: string, empty: string) => {
    const items = data!.items.filter((candidate) => candidate.kind === kind);
    return (
      <section className={s.panel}>
        <h2>
          {title} ({items.length})
        </h2>
        {items.length ? (
          <ul className={s.records}>
            {items.map((candidate) => (
              <li key={candidate.id}>
                <div className={s.recordTitle}>
                  <div>
                    <h3>{candidate.title}</h3>
                    <p>
                      {candidate.property ? (PROPERTIES[candidate.property] ?? "Cryptic Design") : "Cryptic Design"} · {candidate.summary}
                    </p>
                  </div>
                  <div className={s.wrap}>
                    {channels.map((channel) => {
                      const posted = data!.posts.some((post) => !post.removedAt && post.channel === channel && about(post, candidate));
                      const plan = active.find((entry) => entry.channel === channel && about(entry, candidate));
                      if (!posted && !plan) return null;
                      return (
                        <span key={channel} className="account-status-label" data-state={plan ? planState(plan).tone : "open"}>
                          {plan ? CHANNELS[channel] + ": " + planState(plan).label : "On " + CHANNELS[channel]}
                        </span>
                      );
                    })}
                  </div>
                </div>
                {may(candidate.property, "author") && (
                  <button className="button secondary" aria-label={"Prepare a post about " + candidate.title} onClick={() => open(candidate.id, "x")}>
                    Prepare a post
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.empty}>{empty}</p>
        )}
      </section>
    );
  };

  return (
    <>
      <p className={s.empty}>
        Only public titles, summaries, text and pictures are offered here. You post on X and Facebook yourself. Nothing is
        sent from this page.
      </p>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <div role="status" className={s.message}>
        {message}
      </div>
      {!data ? (
        busy ? (
          <p className={s.empty}>Loading posts…</p>
        ) : (
          <div>
            <button className="button secondary" onClick={() => void load()}>
              Load posts again
            </button>
          </div>
        )
      ) : (
        <>
          {item && may(item.property, "author") && (
            <PostEditor
              key={item.id + selected!.channel}
              item={item}
              plans={data.plans}
              pictures={data.pictures[item.id] ?? []}
              origin={data.origin}
              channel={selected!.channel}
              busy={busy}
              canPublish={may(item.property, "publish")}
              request={request}
              send={send}
              close={() => setSelected(undefined)}
              report={setMessage}
            />
          )}
          {stale.length > 0 && (
            <section className={s.panel}>
              <h2>Posts to remove ({stale.length})</h2>
              <PostRows posts={stale} items={data.items} plans={data.plans} origin={data.origin} canPost={everywhere} busy={busy} remove={remove} />
            </section>
          )}
          <section className={s.panel}>
            <div className={s.recordTitle}>
              <h2>Next up</h2>
              {reminders.length > 0 && (
                <button className="button secondary" onClick={saveCalendar}>
                  Download calendar reminders
                </button>
              )}
            </div>
            <dl className={c.next}>
              <div>
                <dt>Ready to post now</dt>
                <dd>{due.length}</dd>
              </div>
              <div>
                <dt>Waiting for approval</dt>
                <dd>{active.filter((plan) => plan.live && (plan.status === "draft" || plan.changed)).length}</dd>
              </div>
              <div>
                <dt>Approved for later</dt>
                <dd>{active.filter((plan) => plan.live && plan.status === "approved" && !plan.changed && !due.includes(plan)).length}</dd>
              </div>
            </dl>
            {active.length > 0 && (
              <ul className={s.records}>
                {active.slice(0, 8).map((plan) => {
                  const state = planState(plan);
                  const found = pathOf(plan);
                  const stops = found ? postChecks(plan, data.origin + found.path, data.plans).filter((check) => check.stop).length : 0;
                  return (
                    <li key={plan.id}>
                      <div className={s.recordTitle}>
                        <div>
                          <h3>
                            {CHANNELS[plan.channel]}: {plan.title}
                          </h3>
                          <p>
                            {plan.plannedAt ? showTime(plan.plannedAt) + ", Austin time" : "No time yet"}
                            {plan.parts.length > 1 && ` · ${plan.channel === "x" ? plan.parts.length - 1 + (plan.parts.length === 2 ? " reply" : " replies") : "First comment"}`}
                            {stops > 0 && ` · ${stops} to fix`}
                          </p>
                        </div>
                        <span className="account-status-label" data-state={state.tone}>
                          {state.label}
                        </span>
                      </div>
                      {found && may(plan.property, "author") && (
                        <button className="button secondary" aria-label={`Open the ${CHANNELS[plan.channel]} post about ${plan.title}`} onClick={() => open(found.id, plan.channel)}>
                          Open this post
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <PostCalendar
            plans={data.plans}
            canMove={(plan) => may(plan.property, plan.status === "draft" ? "author" : "publish")}
            move={move}
            open={(plan) => {
              const found = pathOf(plan);
              if (found) open(found.id, plan.channel);
              else setError("The page behind this post is no longer public.");
            }}
          />
          {list("story", "Public stories", "No published story has a Public section yet.")}
          {list("release", "Public releases", "No public releases.")}
          <section className={s.panel}>
            <h2>Saved posts ({rest.length})</h2>
            {rest.length ? (
              <PostRows posts={rest} items={data.items} plans={data.plans} origin={data.origin} canPost={everywhere} busy={busy} remove={remove} />
            ) : (
              <p className={s.empty}>No posts saved yet.</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
