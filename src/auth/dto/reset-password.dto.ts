import { Transform } from 'class-transformer';
import { IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';
import { normalizePhone } from '../normalize-phone';
import { PASSWORD_RULE_MESSAGE, PASSWORD_RULE_REGEX } from '../password-rules';

export class ResetPasswordDto {
  @Transform(({ value }) => (typeof value === 'string' ? normalizePhone(value) : value))
  @IsString()
  @MinLength(8)
  @MaxLength(20)
  telefono!: string;

  @IsString()
  @Length(6, 6)
  @Matches(/^\d{6}$/)
  code!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(PASSWORD_RULE_REGEX, { message: PASSWORD_RULE_MESSAGE })
  newPassword!: string;
}
