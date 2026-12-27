import { Link } from '@tanstack/react-router';
import { cn } from '@/lib/utils.ts';
import { type NavItem, PRIMARY_NAV, SETTINGS_NAV } from './nav-items.ts';

function NavLink({
  item,
  collapsed,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      activeOptions={{ exact: item.to === '/' }}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
      className={cn(
        'flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-text',
        'hover:bg-surface-hover hover:text-text',
        'data-[status=active]:bg-surface-hover data-[status=active]:font-semibold data-[status=active]:text-text',
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      <span className={cn(collapsed && 'sr-only')}>{item.label}</span>
    </Link>
  );
}

// The navigation landmark used by both the sidebar and the phone drawer.
export function NavList({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col">
      <ul aria-label="Primary" className="flex flex-col gap-0.5">
        {PRIMARY_NAV.map((item) => (
          <li key={item.id}>
            <NavLink item={item} collapsed={collapsed} {...(onNavigate ? { onNavigate } : {})} />
          </li>
        ))}
      </ul>
      <div className="flex-1" />
      <ul aria-label="Secondary" className="flex flex-col gap-0.5 border-t pt-2">
        <li>
          <NavLink
            item={SETTINGS_NAV}
            collapsed={collapsed}
            {...(onNavigate ? { onNavigate } : {})}
          />
        </li>
      </ul>
    </nav>
  );
}
