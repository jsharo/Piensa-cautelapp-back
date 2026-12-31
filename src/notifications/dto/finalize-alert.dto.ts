import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

function firstText(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return '';
}

export class FinalizeAlertDto {
  @IsOptional()
  @IsString()
  estadoPaciente?: string;

  @IsOptional()
  @IsString()
  observacion?: string;

  @Transform(({ obj }) => firstText(obj.estado_paciente, obj.estadoPaciente, obj.observacion))
  @IsString()
  @IsNotEmpty({ message: 'El informe del estado del paciente es obligatorio' })
  @MaxLength(1000, { message: 'El informe no puede superar 1000 caracteres' })
  estado_paciente!: string;
}
