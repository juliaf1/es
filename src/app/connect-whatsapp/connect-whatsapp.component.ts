import { Component, OnInit, OnDestroy } from '@angular/core';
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
  status: Status = 'idle';
  cancelledStep: string | null = null;

  private invitationNonce = '';
  private sessionData: Record<string, unknown> = {};
  private messageHandler = (event: MessageEvent) => this.handleMessage(event);

  constructor(private route: ActivatedRoute) {}

  ngOnInit(): void {
    this.invitationNonce = this.route.snapshot.queryParamMap.get('invitation_nonce') ?? '';
    if (!this.invitationNonce) {
      console.error('[WA Signup] Missing invitation_nonce — cannot start signup');
      this.status = 'error';
      return;
    }

    this.loadFbSdk();
    window.addEventListener('message', this.messageHandler);
  }

  ngOnDestroy(): void {
    window.removeEventListener('message', this.messageHandler);
  }

  private loadFbSdk(): void {
    if (document.getElementById('facebook-jssdk')) return;

    window.fbAsyncInit = () => {
      window.FB.init({
        appId: environment.fbAppId,
        cookie: true,
        xfbml: true,
        version: 'v23.0',
      });
      this.launchWhatsAppSignup();
    };

    const script = document.createElement('script');
    script.id = 'facebook-jssdk';
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.async = true;
    document.body.appendChild(script);
  }

  launchWhatsAppSignup(): void {
    this.status = 'idle';
    this.cancelledStep = null;

    window.FB.login(
      (response: any) => this.fbLoginCallback(response),
      {
        config_id: environment.fbConfigId,
        response_type: 'code',
        override_default_response_type: true,
        extras: {
          setup: {
            solutionID: environment.fbSolutionId,
            invitation_nonce: this.invitationNonce,
          },
          sessionInfoVersion: 3,
        },
      },
    );
  }

  private fbLoginCallback(response: any): void {
    console.log('[WA Signup] FB.login callback:', response);

    if (response.status === 'connected' && response.authResponse) {
      this.sessionData['code'] = response.authResponse.code;
      console.log('[WA Signup] code received:', response.authResponse.code);
    } else {
      this.status = 'cancelled';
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
        this.status = 'connected';
        console.log('[WA Signup] full session data:', this.sessionData);
      }

      if (data.event === 'CANCEL') {
        this.cancelledStep = data.data?.current_step ?? 'unknown';
        this.status = 'cancelled';
      }
    } catch {
      // non-JSON messages on this channel are normal, ignore
    }
  }
}
