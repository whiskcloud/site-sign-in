export type DevCall = { kind: "new-upload" | "upload" | "email" | "unknown"; id: string };

export const devCall = (path: string, method: string): DevCall => {
  if (path === "/uploads" && method === "POST") return { kind: "new-upload", id: "" };
  const up = /^\/uploads\/([A-Za-z0-9_-]+)$/.exec(path);
  if (up && method === "GET") return { kind: "upload", id: up[1] };
  return { kind: path === "/email/send" ? "email" : "unknown", id: "" };
};
