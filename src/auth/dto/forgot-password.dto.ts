import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { normalizePhone } from '../normalize-phone';

export class ForgotPasswordDto {
  @Transform(({ value }) => (typeof value === 'string' ? normalizePhone(value) : value))
  @IsString()
  @MinLength(8)
  @MaxLength(20)
  telefono!: string;
}
