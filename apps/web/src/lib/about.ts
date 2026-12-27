import pkg from '../../package.json';

export const APP_VERSION: string = pkg.version;

export function aboutText(version: string = APP_VERSION): string {
  return `Runvey ${version}. From Foundry App Studio. Licensed under AGPL-3.0.`;
}
