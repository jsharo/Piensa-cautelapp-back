import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { normalizeEmail } from '../normalize-email';
import { normalizePhone } from '../normalize-phone';
import { PASSWORD_RULE_MESSAGE, PASSWORD_RULE_REGEX } from '../password-rules';

export class RegisterDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  nombre?: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(30)
  @Matches(/^[a-z0-9_]+$/, { message: 'El usuario solo puede tener letras, números y guion bajo' })
  nombre_usuario!: string;

  @Transform(({ value }) => (typeof value === 'string' ? normalizeEmail(value) : value))
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @Transform(({ value }) => (typeof value === 'string' ? normalizePhone(value) : value))
  @IsString()
  @MinLength(8)
  @MaxLength(20)
  telefono!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  especialidad?: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(PASSWORD_RULE_REGEX, { message: PASSWORD_RULE_MESSAGE })
  contrasena!: string;
}
