import type { KeyboardEvent, ReactNode } from 'react';

interface Props<Id extends string> {
  tabs: readonly { id: Id; label: string }[];
  current: Id;
  onChange: (id: Id) => void;
  panels: Record<Id, ReactNode>;
}

/** Tabs that follow the standard keyboard pattern: arrow keys move, Tab goes into the panel. */
export function Tabs<Id extends string>({ tabs, current, onChange, panels }: Props<Id>) {
  function move(event: KeyboardEvent) {
    const i = tabs.findIndex((t) => t.id === current);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length]!;
    onChange(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  }
  return (
    <div className="views">
      <div className="tabs" role="tablist" aria-label="Match views" onKeyDown={move}>
        {tabs.map((t) => (
          <button key={t.id} id={`tab-${t.id}`} role="tab" aria-selected={t.id === current} aria-controls="panel"
            tabIndex={t.id === current ? 0 : -1} onClick={() => onChange(t.id)}>{t.label}</button>
        ))}
      </div>
      <div className="panel" id="panel" role="tabpanel" aria-labelledby={`tab-${current}`} key={current}>{panels[current]}</div>
    </div>
  );
}
