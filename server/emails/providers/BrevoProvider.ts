import { EmailProvider, EmailOptions } from '../EmailProvider.js';
import Logger from '../../misc/Logger.js';

export class BrevoProvider implements EmailProvider {
    private apiKey: string;
    private senderEmail: string;
    private senderName: string;

    constructor(apiKey: string, senderEmail: string, senderName = 'DUCC') {
        Logger.info(`[BrevoProvider] Initializing Brevo API provider for ${senderEmail}`);
        this.apiKey = apiKey;
        this.senderEmail = senderEmail;
        this.senderName = senderName;
    }

    async sendEmail(options: EmailOptions): Promise<void> {
        Logger.info(`[BrevoProvider] Sending email to ${options.to}...`);
        const response = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
                'accept': 'application/json',
                'api-key': this.apiKey,
                'content-type': 'application/json'
            },
            body: JSON.stringify({
                sender: {
                    name: this.senderName,
                    email: this.senderEmail
                },
                to: [{ email: options.to }],
                subject: options.subject,
                htmlContent: options.html,
                ...(options.text ? { textContent: options.text } : {})
            })
        });

        if (!response.ok) {
            const errorBody = await response.text();
            throw new Error(`Brevo API error (${response.status}): ${errorBody}`);
        }

        Logger.info(`[BrevoProvider] Email sent successfully to ${options.to}`);
    }
}