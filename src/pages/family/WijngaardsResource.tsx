import { BookOpen, Search } from 'lucide-react';
import { useFamily } from './context';

const resources = {
  guide: { href: '/wijngaards/public/nicole', label: 'Nicole’s research guide', Icon: Search },
  book: { href: '/wijngaards/public/book.pdf', label: 'Family book (PDF)', Icon: BookOpen },
};

/** The guide and the book belong to the edition introducing the seven children. */
export function WijngaardsResource({ kind, menu = false }: { kind: keyof typeof resources; menu?: boolean }) {
  const { family } = useFamily();
  if (!family.artifacts.some(a => a.id === 'nic-seven')) return null;
  const { href, label, Icon } = resources[kind];
  return (
    <a href={href} role={menu ? 'menuitem' : undefined} className={menu
      ? 'flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] text-ink-2 hover:bg-surface-2 hover:text-ink'
      : 'no-print inline-flex min-h-10 items-center gap-2 text-sm text-accent underline underline-offset-4'}>
      <Icon aria-hidden size={16} className="shrink-0" />{label}
    </a>
  );
}
