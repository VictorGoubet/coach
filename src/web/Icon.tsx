const PATHS = {
  today: "M12 3.5a8.5 8.5 0 1 1-8.1 5.9M12 7.8v4.5l3 1.9",
  trends: "M4 17.5l5-5.5 3.6 3.4L20 7.5M15.2 7.5H20v4.8",
  history: "M4.5 6.5h15M4.5 12h15M4.5 17.5h9",
  photos: "M5.5 4.5h13a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2zM4 16.5l4.7-4.4 3.6 3.3 2.9-2.6 5 4.4M15.6 8.9h.01",
  me: "M12 11.8a3.9 3.9 0 1 0 0-7.8 3.9 3.9 0 0 0 0 7.8zM4.6 20c.7-3.4 3.6-5.2 7.4-5.2s6.7 1.8 7.4 5.2",
  settings: "M4 7.5h9M18 7.5h2M15.5 10a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM4 16.5h2M11 16.5h9M8.5 19a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  search: "M10.8 17.1a6.3 6.3 0 1 0 0-12.6 6.3 6.3 0 0 0 0 12.6zM15.5 15.5l4.2 4.2",
  add: "M12 5v14M5 12h14",
  close: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  next: "M9.5 6l6 6-6 6",
  back: "M14.5 6l-6 6 6 6",
};

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>;
}
