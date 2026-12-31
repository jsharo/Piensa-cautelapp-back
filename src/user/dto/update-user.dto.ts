import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { normalizeEmail } from '../../auth/normalize-email';

const ifPresent = (_: unknown, value: unknown) => value !== undefined;

export class UpdateUserDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @ValidateIf(ifPresent)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  nombre?: string;

  @Transform(({ value }) => (typeof value === 'string' ? normalizeEmail(value) : value))
  @ValidateIf(ifPresent)
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ValidateIf(ifPresent)
  @IsString()
  @MinLength(8)
  @MaxLength(20)
  telefono?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  especialidad?: string;

  @ValidateIf(ifPresent)
  @IsString()
  @MinLength(6)
  @MaxLength(72)
  contrasena?: string;

  @IsOptional()
  @IsString()
  @MinLength(6)
  @MaxLength(72)
  contrasena_actual?: string;

  @IsOptional()
  @IsString()
  foto_url?: string | null;

  @IsOptional()
  @IsString()
  imagen?: string | null;
}
