import type { HelpSearchHit } from '@runvey/contracts';
import { useNavigate } from '@tanstack/react-router';
import { BookOpen, Search } from 'lucide-react';
import { useState } from 'react';
import { useAiPanel } from '@/app-shell/ai-panel-state.tsx';
import { useHelpSearch } from '@/help/api.ts';
import { useHelp } from '@/help/help-state.tsx';
import { useHotkey } from '@/lib/hotkeys.ts';
import { modKeyLabel } from '@/lib/platform.ts';
import { useTheme } from '@/theme/ThemeProvider.tsx';
import { useOpenTool } from '@/tools/tool-dialog-state.tsx';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/ui/command.tsx';
import { Kbd } from '@/ui/kbd.tsx';
import { COMMAND_GROUPS, HELP_GROUP, type CommandItem as Item } from './command-items.ts';
import { useCommandPalette } from './palette-state.tsx';

export function SearchButton() {
  const { setOpen } = useCommandPalette();
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="flex h-9 items-center gap-2 rounded-md border px-2.5 text-sm text-muted-text hover:bg-surface-hover"
    >
      <Search className="size-4" aria-hidden="true" />
      <span>Search</span>
      <Kbd className="hidden sm:inline-flex">{`${modKeyLabel()} K`}</Kbd>
    </button>
  );
}

export function CommandPalette() {
  const { open, setOpen, returnFocusTo } = useCommandPalette();
  const { toggle: toggleAi } = useAiPanel();
  const { setPreference } = useTheme();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const help = useHelp();
  const openTool = useOpenTool();
  const helpSearch = useHelpSearch(query);
  const hits = helpSearch.q === query.trim() ? (helpSearch.data?.hits ?? []) : [];

  useHotkey('mod+k', () => setOpen(!open), { allowInInputs: true });

  const run = (item: Item) => {
    setOpen(false);
    setQuery('');
    if (item.kind === 'navigate') void navigate({ to: item.to });
    else if (item.kind === 'tool') openTool(item.toolId);
    else if (item.kind === 'ai') toggleAi();
    else if (item.kind === 'help') help.setOpen(true);
    else setPreference(item.theme);
  };
  const openHit = (hit: HelpSearchHit) => {
    setOpen(false);
    setQuery('');
    void navigate({
      to: '/help/$articleId',
      params: { articleId: hit.articleId },
      ...(hit.anchor ? { hash: hit.anchor } : {}),
    });
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) setQuery('');
      }}
      title="Search Runvey"
      description="Search pages, tools, actions and help, then press Enter."
      showCloseButton={false}
      className="bg-surface-raised"
      // Opened by hotkey as often as by button, so there is no single trigger:
      // return focus to whatever had it when the palette opened.
      onCloseAutoFocus={(event) => {
        const target = returnFocusTo.current;
        returnFocusTo.current = null;
        if (target?.isConnected) {
          event.preventDefault();
          target.focus();
        }
      }}
    >
      <CommandInput
        placeholder="Search pages, tools and actions…"
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        <CommandEmpty>{`No results for "${query}"`}</CommandEmpty>
        {COMMAND_GROUPS.map((group) => (
          <CommandGroup key={group.heading} heading={group.heading}>
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <CommandItem
                  key={item.id}
                  value={`${group.heading} ${item.label}`}
                  onSelect={() => run(item)}
                >
                  <Icon className="size-4" aria-hidden="true" />
                  <span>{item.label}</span>
                  {item.kind === 'navigate' && item.shortcut ? (
                    <CommandShortcut>{item.shortcut}</CommandShortcut>
                  ) : null}
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
        {hits.length ? (
          <CommandGroup heading={HELP_GROUP}>
            {hits.map((hit) => (
              <CommandItem
                key={`${hit.articleId}#${hit.anchor ?? ''}`}
                // The server already matched these; the query in the value keeps them listed.
                value={`${HELP_GROUP} ${query} ${hit.articleId} ${hit.anchor ?? ''}`}
                onSelect={() => openHit(hit)}
              >
                <BookOpen className="size-4" aria-hidden="true" />
                <span>
                  {hit.sectionTitle
                    ? `${hit.articleTitle} — ${hit.sectionTitle}`
                    : hit.articleTitle}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
      </CommandList>
    </CommandDialog>
  );
}
