import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AxiosError } from 'axios';

export function externalServiceException(
  error: AxiosError,
  serviceName: string,
): BadGatewayException | ServiceUnavailableException {
  if (!error.response) {
    return new ServiceUnavailableException(
      `${serviceName} is currently unavailable`,
      { cause: error },
    );
  }

  return new BadGatewayException(`${serviceName} request failed`, {
    cause: error,
  });
}
