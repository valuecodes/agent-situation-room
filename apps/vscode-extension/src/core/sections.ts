import type { AgentSession } from "~/core/types";

/**
 * What a conversation needs from you, used for the recap tiles and the
 * filter. `attention` is the inbox: waiting on a permission or an answer,
 * finished and ready for review, stopped, or in a state we cannot read.
 * `completed` is only what the user marked complete.
 */
type Bucket = "attention" | "running" | "snoozed" | "completed";

/** Where a conversation is listed. Pinned ones stay on top whatever their state. */
type Section = "pinned" | "active" | "working" | "snoozed" | "settled";

type Recap = Record<Bucket, number>;

const SECTION_OF_BUCKET: Record<Bucket, Section> = {
  attention: "active",
  running: "working",
  snoozed: "snoozed",
  completed: "settled",
};

const bucketOf = (
  session: Pick<AgentSession, "status">,
  snoozed: boolean
): Bucket => {
  if (snoozed) {
    return "snoozed";
  }
  switch (session.status) {
    case "in-progress": {
      return "running";
    }
    case "permission":
    case "question":
    case "idle":
    case "unknown": {
      // Includes sessions that stopped running without being settled: they
      // stay yours to review until you mark them complete.
      return "attention";
    }
    case "completed": {
      // Only the user settles a conversation (Complete).
      return "completed";
    }
    default: {
      return session.status satisfies never;
    }
  }
};

const sectionOf = (bucket: Bucket, pinned: boolean): Section =>
  pinned ? "pinned" : SECTION_OF_BUCKET[bucket];

const recapOf = (buckets: Bucket[]): Recap => {
  const recap: Recap = { attention: 0, running: 0, snoozed: 0, completed: 0 };
  for (const bucket of buckets) {
    recap[bucket] += 1;
  }
  return recap;
};

export type { Bucket, Recap, Section };
export { bucketOf, recapOf, sectionOf };
