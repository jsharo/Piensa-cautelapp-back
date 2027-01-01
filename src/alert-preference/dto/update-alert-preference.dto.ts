import { IsIn } from 'class-validator';

export class UpdateAlertPreferenceDto {
  @IsIn(['fullscreen', 'notification'], {
    message: 'alertMode debe ser fullscreen o notification',
  })
  alertMode!: 'fullscreen' | 'notification';
}
