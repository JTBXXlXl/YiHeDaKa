/** Literal paths keep scene resources visible to release-packaging tools. */
export const CARTOON_SCENE_ART = {
  garden: '/assets/cartoon/garden.jpg',
  cozy: '/assets/cartoon/cozy.jpg',
  journal: '/assets/cartoon/journal.jpg',
  desk: '/assets/cartoon/desk.jpg',
  post: '/assets/cartoon/post.jpg',
  guide: '/assets/cartoon/guide.jpg',
  celebrate: '/assets/cartoon/celebrate.jpg',
  shield: '/assets/cartoon/shield.jpg',
} as const;
export const PEACH_SCENE_ART = '/assets/peach-soda/reader.png';

export function themeSceneArt(scene: string, themeId: string): string {
  if (themeId === 'peach-soda') return PEACH_SCENE_ART;
  const art = CARTOON_SCENE_ART[scene as keyof typeof CARTOON_SCENE_ART];
  return typeof art === 'string' ? art : CARTOON_SCENE_ART.garden;
}
