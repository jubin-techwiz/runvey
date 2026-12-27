type NavigatorWithUAData = Navigator & { userAgentData?: { platform?: string } };

export function isMac(): boolean {
  const nav = navigator as NavigatorWithUAData;
  const platform = nav.userAgentData?.platform ?? nav.platform ?? '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

// The label for the platform's command modifier: ⌘ on macOS, Ctrl elsewhere.
export function modKeyLabel(): string {
  return isMac() ? '⌘' : 'Ctrl';
}
