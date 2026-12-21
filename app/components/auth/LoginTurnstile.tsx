import React from 'react';
import { AuthMessage } from './AuthScreen';

type LoginTurnstileProps = {
  onTokenChange: (token: string) => void;
  resetVersion: number;
};

export default function LoginTurnstile(_props: LoginTurnstileProps) {
  return <AuthMessage message="此客户端尚未接入登录安全验证。为保护账号安全，暂不能继续登录。" variant="info" />;
}
