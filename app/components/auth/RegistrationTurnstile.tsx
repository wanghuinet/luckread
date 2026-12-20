import React from 'react';

import { AuthMessage } from './AuthScreen';

type RegistrationTurnstileProps = {
  onTokenChange: (token: string) => void;
  resetVersion: number;
};

/** Safe generic fallback; native/web bundlers resolve their platform-specific implementation first. */
export default function RegistrationTurnstile(_props: RegistrationTurnstileProps) {
  return (
    <AuthMessage
      message="此客户端尚未接入安全验证。为保护账号安全，暂不能提交注册。"
      variant="info"
    />
  );
}
