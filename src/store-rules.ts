export const movedTypes = (all: readonly { id: number }[], id: number, by: -1 | 1): number[] => {
  const i = all.findIndex((t) => t.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= all.length) return [];
  return all.map((t) => t.id).map((t, k) => (k === i ? all[j].id : k === j ? all[i].id : t));
};

export const tooShortPhone = (phoneKey: string) => phoneKey.replace(/\D/g, "").length < 7;

export const likePattern = (q: string) => `%${q}%`;
