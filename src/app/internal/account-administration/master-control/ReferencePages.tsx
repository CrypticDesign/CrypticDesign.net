import { RELEASES, isPubliclyRenderable, releaseDestination } from "@/lib/releases";
import s from "./workspace.module.css";

const words = (value: string) => value.replace(/[._-]/g, " ").replace(/^\w/, (char) => char.toUpperCase());
const kinds = { video: "Video", audio: "Audio", game: "Game", article: "Article", lab: "Visual study" };
const day = (value: string) =>
  new Date(value + "T00:00:00Z").toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" });

/** Releases are kept in the site's code, so this page only reads them. */
export function Releases({ siteOrigin }: { siteOrigin: string }) {
  return (
    <section className={s.panel}>
      <h2>Site releases ({RELEASES.length})</h2>
      <p className={s.empty}>These come from the site’s code. Changing one needs a site update, not this workspace.</p>
      <ul className={s.records}>
        {RELEASES.map((release) => {
          const shown = isPubliclyRenderable(release);
          return (
            <li key={release.slug}>
              <div className={s.recordTitle}>
                <div>
                  <h3>{release.title}</h3>
                  <p>{kinds[release.kind]}</p>
                </div>
                <span className="account-status-label" data-state={shown ? "open" : "closed"}>
                  {shown ? "On the site" : "Not on the site"}
                </span>
              </div>
              <dl className="account-identity-grid">
                <div>
                  <dt>Rights</dt>
                  <dd>{words(release.rights_status)}</dd>
                </div>
                <div>
                  <dt>Who can open it</dt>
                  <dd>{words(release.visibility_status)}</dd>
                </div>
                <div>
                  <dt>Publication</dt>
                  <dd>{words(release.publication_status)}</dd>
                </div>
                <div>
                  <dt>Owner</dt>
                  <dd>{release.owner}</dd>
                </div>
                <div>
                  <dt>Last reviewed</dt>
                  <dd>{day(release.last_reviewed)}</dd>
                </div>
                <div>
                  <dt>Review note</dt>
                  <dd>{release.approval_notes}</dd>
                </div>
              </dl>
              {shown && (
                <a className="button secondary" href={siteOrigin + releaseDestination(release)}>
                  Open {release.title}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const atlassian = "https://crypticdesign.atlassian.net";
const systems: { name: string; detail: string; connected: boolean; href?: string; action?: string }[] = [
  {
    name: "Story storage",
    detail: "Drafts, reviews, saved revisions and history. This is the local test copy on this computer.",
    connected: true,
  },
  {
    name: "Creator files",
    detail: "Images, audio and other creator files stay private on this computer. Media storage above shows where.",
    connected: true,
  },
  {
    name: "Reader site",
    detail: "Published stories appear on the local copy of the site. Releases puts public stories on the live site.",
    connected: true,
  },
  {
    name: "Jira",
    detail: "Tickets stay in Jira. This workspace doesn’t read or change them.",
    connected: false,
    href: atlassian + "/browse/CRY",
    action: "Open Jira",
  },
  {
    name: "Confluence",
    detail: "Specifications stay in Confluence. This workspace doesn’t read or change them.",
    connected: false,
    href: atlassian + "/wiki/spaces/TEAM",
    action: "Open Confluence",
  },
  { name: "X", detail: "You post by hand from Social posts. This workspace has no access to your X account.", connected: false },
  { name: "Facebook", detail: "You post by hand from Social posts. This workspace has no access to your Facebook account.", connected: false },
];
const reports = [
  ["Membership", "No membership figures are connected, so none are shown."],
  ["Audience", "No readership or traffic figures are connected, so none are shown."],
];

/** A written record, not a live check. Update it when a connection changes. */
export function Connections() {
  return (
    <>
      <section className={s.panel}>
        <h2>Connected systems</h2>
        <ul className={s.records}>
          {systems.map((system) => (
            <li key={system.name}>
              <div className={s.recordTitle}>
                <div>
                  <h3>{system.name}</h3>
                  <p>{system.detail}</p>
                </div>
                <span className="account-status-label" data-state={system.connected ? "open" : "closed"}>
                  {system.connected ? "Connected" : "Not connected"}
                </span>
              </div>
              {system.href && (
                <a className="button secondary" href={system.href} target="_blank" rel="noreferrer">
                  {system.action}
                </a>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className={s.panel}>
        <h2>Reports</h2>
        <dl className="account-setting-list">
          {reports.map(([name, detail]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{detail}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
