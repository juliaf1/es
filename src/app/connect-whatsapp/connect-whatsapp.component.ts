import { Component, OnInit, OnDestroy, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { CommonModule } from '@angular/common';
import { environment } from '../../environments/environment';

declare global {
  interface Window {
    FB: any;
    fbAsyncInit: () => void;
  }
}

type Status = 'idle' | 'connected' | 'cancelled' | 'error';

@Component({
  selector: 'app-connect-whatsapp',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './connect-whatsapp.component.html',
  styleUrl: './connect-whatsapp.component.scss',
})
export class ConnectWhatsappComponent implements OnInit, OnDestroy {
  status = signal<Status>('idle');
  cancelledStep = signal<string | null>(null);
  errorMessage = signal<string | null>(null);
  sdkReady = signal(false);
  loginInProgress = signal(false);

  private invitationNonce = '';
  private sessionData: Record<string, unknown> = {};
  private messageHandler = (event: MessageEvent) => this.handleMessage(event);
  private sdkLoadTimeoutId: ReturnType<typeof setTimeout> | null = null;

  constructor(private route: ActivatedRoute) {}

  ngOnInit(): void {
    this.invitationNonce = this.route.snapshot.queryParamMap.get('invitation_nonce') ?? '';
    if (!this.invitationNonce) {
      this.fail('Missing invitation link parameter.', 'Missing invitation_nonce — cannot start signup');
      return;
    }

    if (!environment.fbAppId || !environment.fbConfigId) {
      this.fail(
        'WhatsApp signup is not configured. Please contact support.',
        'Missing fbAppId/fbConfigId — set them in src/environments/environment.ts',
      );
      return;
    }

    this.loadFbSdk();
    window.addEventListener('message', this.messageHandler);
  }

  ngOnDestroy(): void {
    window.removeEventListener('message', this.messageHandler);
    if (this.sdkLoadTimeoutId !== null) clearTimeout(this.sdkLoadTimeoutId);
  }

  private loadFbSdk(): void {
    if (document.getElementById('facebook-jssdk')) return;

    window.fbAsyncInit = () => {
      try {
        window.FB.init({
          appId: environment.fbAppId,
          cookie: true,
          autoLogAppEvents: true,
          xfbml: true,
          version: 'v23.0',
        });
        this.sdkReady.set(true);
        if (this.sdkLoadTimeoutId !== null) clearTimeout(this.sdkLoadTimeoutId);
      } catch (err) {
        this.fail('Failed to initialize Facebook SDK.', 'FB.init failed:', err);
      }
    };

    const script = document.createElement('script');
    script.id = 'facebook-jssdk';
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.async = true;
    script.onerror = () => this.fail('Failed to load Facebook SDK.', 'Facebook SDK script failed to load');
    document.body.appendChild(script);

    this.sdkLoadTimeoutId = setTimeout(() => {
      if (!this.sdkReady()) {
        this.fail(
          'Facebook SDK failed to load in time. Check your connection or disable ad blockers, then retry.',
          'FB SDK did not become ready within timeout',
        );
      }
    }, 10000);
  }

  launchWhatsAppSignup(): void {
    if (!this.sdkReady() || !window.FB) {
      this.fail('WhatsApp signup could not be started. Please try again.', 'FB.login called before FB.init');
      return;
    }

    this.status.set('idle');
    this.cancelledStep.set(null);
    this.errorMessage.set(null);
    this.loginInProgress.set(true);

    try {
      window.FB.login(
        (response: any) => this.fbLoginCallback(response),
        {
          config_id: environment.fbConfigId,
          response_type: 'code',
          override_default_response_type: true,
          invitation_nonce: this.invitationNonce,
          extras: {
            version: 'v3',
            setup: {},
            features: [
              {
                name: 'marketing_messages_lite'
              }
            ]
          },
        },
      );
    } catch (err) {
      this.fail('WhatsApp signup could not be started. Please try again.', 'FB.login threw an error:', err);
    }
  }

  private fail(message: string, logMessage: string, err?: unknown): void {
    console.error(`[WA Signup] ${logMessage}`, err ?? '');
    this.errorMessage.set(message);
    this.status.set('error');
    this.loginInProgress.set(false);
  }

  private fbLoginCallback(response: any): void {
    console.log('[WA Signup] FB.login callback:', response);
    this.loginInProgress.set(false);

    if (response.status === 'connected' && response.authResponse) {
      this.sessionData['code'] = response.authResponse.code;
      console.log('[WA Signup] code received:', response.authResponse.code);
    } else {
      this.status.set('cancelled');
    }
  }

  private handleMessage(event: MessageEvent): void {
    const validOrigins = ['https://www.facebook.com', 'https://web.facebook.com'];
    if (!validOrigins.includes(event.origin)) return;

    try {
      const data = JSON.parse(event.data);
      if (data.type !== 'WA_EMBEDDED_SIGNUP') return;

      console.log('[WA Signup] postMessage event:', data.event, data.data);

      if (data.event === 'FINISH') {
        this.sessionData = {
          ...this.sessionData,
          waba_id: data.data.waba_id,
          phone_number_id: data.data.phone_number_id,
          business_id: data.data.business_id,
        };
        this.status.set('connected');
        this.loginInProgress.set(false);
        console.log('[WA Signup] full session data:', this.sessionData);
      }

      if (data.event === 'CANCEL') {
        this.cancelledStep.set(data.data?.current_step ?? 'unknown');
        this.status.set('cancelled');
        this.loginInProgress.set(false);
      }
    } catch {
      // non-JSON messages on this channel are normal, ignore
    }
  }
}
