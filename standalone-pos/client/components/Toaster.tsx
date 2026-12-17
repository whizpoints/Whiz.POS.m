import { create } from 'zustand';

type Toast = { id: number; message: string; type: 'info' | 'success' | 'error' };

const useToasts = create<{ items: Toast[]; add: (t: Toast) => void; remove: (id: number) => void }>(
  (set) => ({
    items: [],
    add: (t) => set((state) => ({ items: [...state.items, t] })),
    remove: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) })),
  }),
);

let counter = 0;

export function toast(message: string, type: Toast['type'] = 'info') {
  const id = ++counter;
  useToasts.getState().add({ id, message, type });
  window.setTimeout(() => useToasts.getState().remove(id), type === 'error' ? 6000 : 3600);
}

export function Toaster() {
  const items = useToasts((state) => state.items);
  return (
    <div className="toast-wrap">
      {items.map((item) => (
        <div key={item.id} className={`toast ${item.type}`}>
          {item.message}
        </div>
      ))}
    </div>
  );
}
