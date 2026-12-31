import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class UpdateDeviceDto {
  @IsOptional()
  @IsNotEmpty()
  @IsString()
  id_dispositivo?: string; // ID del dispositivo del ESP32 (ej: "CA-001", "CA-002")
}
