export function createAttention(doc: { title: string; hidden: boolean }): {
  setName(name: string): void;
  setPage(title: string | null): void;
  notify(text: string): boolean;
  clear(): void;
};
