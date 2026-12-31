import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';

const toInt = ({ value }: { value: unknown }) => {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return value;
};

export class CreateGroupDto {
  @Transform(toInt)
  @IsInt()
  @Min(1)
  userId!: number;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;
}

export class JoinGroupDto {
  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  userId?: number;

  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\s+/g, '').toLowerCase() : value))
  @IsString()
  @Matches(/^[0-9a-f]{8}$/, { message: 'Código de grupo inválido' })
  code!: string;
}

export class LeaveGroupDto {
  @Transform(toInt)
  @IsInt()
  @Min(1)
  userId!: number;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  groupId!: number;
}

export class ShareDeviceDto {
  @Transform(toInt)
  @IsInt()
  @Min(1)
  groupId!: number;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  adultoId!: number;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  userId!: number;
}

export class RemoveMemberDto {
  @Transform(toInt)
  @IsInt()
  @Min(1)
  requesterId!: number;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  groupId!: number;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  memberIdToRemove!: number;
}
