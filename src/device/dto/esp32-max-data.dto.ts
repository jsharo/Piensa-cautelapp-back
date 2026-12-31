import { IsNotEmpty, IsString, IsOptional, IsNumber, IsBoolean } from 'class-validator';

/**
 * DTO para recibir datos del sensor MAX30102 (cada 5 segundos)
 * El ESP32 envía estos datos periódicamente para monitoreo de ritmo cardíaco
 */
export class Esp32MaxDataDto {
  @IsNotEmpty()
  @IsString()
  deviceId!: string; // ID del dispositivo (ej: "CautelApp-D1")

  @IsOptional()
  @IsString()
  userId?: string; // ID del usuario (si está disponible)

  @IsNotEmpty()
  @IsString()
  sensor_type!: string; // Siempre "MAX30102"

  // ===== Datos del sensor MAX30102 =====
  @IsNumber()
  max_ir_value!: number; // Valor IR del sensor

  @IsNumber()
  max_bpm!: number; // Pulsaciones por minuto actuales; 0 si aún no hay lectura

  @IsNumber()
  max_avg_bpm!: number; // Promedio de BPM; 0 si aún no hay lectura

  @IsBoolean()
  max_connected!: boolean; // ¿El sensor está conectado?

  @IsOptional()
  @IsBoolean()
  is_alert?: boolean; // Se acepta por compatibilidad con firmware anterior
}
