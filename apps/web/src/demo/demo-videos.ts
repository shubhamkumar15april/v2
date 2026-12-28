/** The demo's videos. They have no picture or film: playing one shows a placeholder. */
export const DEMO_VIDEOS = [
  {
    id: "demo-squat",
    title: "Goblet squat form",
    kind: "exercise",
    durationSeconds: 95,
  },
  {
    id: "demo-hinge",
    title: "Hip hinge drill",
    kind: "exercise",
    durationSeconds: 120,
  },
  {
    id: "demo-hiit",
    title: "20-minute HIIT class",
    kind: "class",
    durationSeconds: 1200,
  },
  {
    id: "demo-yoga",
    title: "Recovery yoga flow",
    kind: "class",
    durationSeconds: 1800,
  },
].map((video) => ({
  ...video,
  visibility: "members",
  status: "ready",
  thumbnailUrl: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}));
