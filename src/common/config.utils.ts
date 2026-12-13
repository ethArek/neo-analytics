import type { ConfigService } from '@nestjs/config';

export const getConfigUrl = (configService: ConfigService, key: string): string | null => {
  const configured = configService.get<string>(key)?.trim();
  if (!configured) {
    return null;
  }

  return configured.replace(/\/+$/, '');
};
