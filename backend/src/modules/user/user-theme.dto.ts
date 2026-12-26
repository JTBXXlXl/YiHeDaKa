import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

/** IDs match the mini-program catalog; clients own the actual color tokens. */
export const USER_THEME_IDS = [
  'lavender',
  'mint',
  'sky',
  'apricot',
  'rose',
  'teal',
  'iris',
  'sage',
  'coral',
  'lemon',
  'oat',
  'lilac',
  'grow-together',
  'peach-soda',
] as const;

export class UserThemeDto {
  @ApiProperty({ enum: USER_THEME_IDS, default: 'lavender' })
  @IsIn(USER_THEME_IDS)
  themeId!: string;
}
