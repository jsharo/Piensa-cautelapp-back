import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ListDevicesQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string; // Parte del nombre del adulto mayor
}
