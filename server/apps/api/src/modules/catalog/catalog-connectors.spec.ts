import { ConnectorRegistry } from '@app/connectors';
import { CONDITION_OPERATORS } from '@app/engine';
import { createDefinitionValidator } from '../workflows/workflow-validator.js';
import { CATALOG } from './catalog.data.js';

/**
 * The catalogue says what a service offers, the connectors do it. Whatever one has, the
 * other must have too: a workflow that can be saved must be able to run.
 */
describe('catalogue and connectors', () => {
  const connectors = new ConnectorRegistry().list();

  const offered = (kind: 'actions' | 'reactions') =>
    CATALOG.services
      .flatMap((service) =>
        service[kind].map((entry) => `${service.id}.${entry.id}`),
      )
      .sort();

  it('runs every REAction of the catalogue, and nothing else', () => {
    const handled = connectors
      .flatMap((c) =>
        Object.keys(c.reactions).map((id) => `${c.serviceId}.${id}`),
      )
      .sort();
    expect(handled).toEqual(offered('reactions'));
  });

  const actionsDetectedBy = (detection: 'polling' | 'webhook') =>
    CATALOG.services
      .flatMap((service) =>
        service.actions
          .filter((action) => action.detection === detection)
          .map((action) => `${service.id}.${action.id}`),
      )
      .sort();

  it('detects every polled Action of the catalogue, and nothing else', () => {
    const polled = connectors
      .flatMap((c) =>
        Object.keys(c.actions ?? {}).map((id) => `${c.serviceId}.${id}`),
      )
      .sort();
    expect(polled).toEqual(actionsDetectedBy('polling'));
  });

  it('listens to every pushed Action of the catalogue, and nothing else', () => {
    const listened = connectors
      .flatMap((c) =>
        Object.keys(c.listeners ?? {}).map((id) => `${c.serviceId}.${id}`),
      )
      .sort();
    expect(listened).toEqual(actionsDetectedBy('webhook'));
    expect(
      [...actionsDetectedBy('polling'), ...actionsDetectedBy('webhook')].sort(),
    ).toEqual(offered('actions'));
  });

  it("routes the pushed events of a service by a param every pushed Action has, unless they are the owner's own", () => {
    for (const connector of connectors) {
      expect(connector.push !== undefined).toBe(
        connector.listeners !== undefined,
      );
      if (connector.push?.kind !== 'param') continue;
      const service = CATALOG.services.find(
        (s) => s.id === connector.serviceId,
      )!;
      for (const action of service.actions) {
        expect(action.params.required, `${service.id}.${action.id}`).toContain(
          connector.push.scopeParam,
        );
      }
    }
  });

  it('gives the choices of every x-options param, naming only sibling params', () => {
    const wanted = new Set<string>();
    for (const service of CATALOG.services) {
      for (const entry of [...service.actions, ...service.reactions]) {
        for (const property of Object.values(entry.params.properties)) {
          const optionsId = (property as Record<string, unknown>)['x-options'];
          if (typeof optionsId !== 'string') continue;
          wanted.add(`${service.id}.${optionsId}`);
          const siblings = (property as Record<string, unknown>)[
            'x-options-params'
          ];
          for (const sibling of (siblings as string[] | undefined) ?? []) {
            expect(Object.keys(entry.params.properties)).toContain(sibling);
          }
        }
      }
    }
    const provided = connectors.flatMap((c) =>
      Object.keys(c.options ?? {}).map((id) => `${c.serviceId}.${id}`),
    );
    expect(provided.sort()).toEqual([...wanted].sort());
  });

  it('has a connector for every service, and a service for every connector', () => {
    expect(connectors.map((c) => c.serviceId).sort()).toEqual(
      CATALOG.services.map((s) => s.id).sort(),
    );
  });

  it('connects with OAuth exactly the services the catalogue says, at the same provider', () => {
    const fromCatalogue = CATALOG.services
      .map(
        (s) => `${s.id}:${s.auth.type === 'oauth2' ? s.auth.provider : 'none'}`,
      )
      .sort();
    const fromConnectors = connectors
      .map((c) => `${c.serviceId}:${c.auth?.provider ?? 'none'}`)
      .sort();
    expect(fromConnectors).toEqual(fromCatalogue);
  });

  it('evaluates every condition operator of the catalogue, and nothing else', () => {
    expect([...CONDITION_OPERATORS].sort()).toEqual(
      CATALOG.conditionOperators.map((o) => o.id).sort(),
    );
  });

  describe('a workflow built from it', () => {
    const validate = createDefinitionValidator(CATALOG);
    const definition = (triggerParams: object) => ({
      nodes: [
        {
          id: 'trigger',
          type: 'trigger',
          service: 'timer',
          action: 'schedule',
          params: triggerParams,
        },
        {
          id: 'sent',
          type: 'reaction',
          service: 'discord',
          reaction: 'send_message',
          params: {
            guildId: '1180000000000000000',
            channelId: '1180000000000000001',
            content:
              'Good morning, it is {{ trigger.weekday }} {{ trigger.date }}',
          },
        },
        {
          id: 'cond',
          type: 'condition',
          left: '{{ trigger.weekday }}',
          operator: 'equals',
          right: 'friday',
        },
        {
          id: 'edited',
          type: 'reaction',
          service: 'discord',
          reaction: 'edit_message',
          params: {
            guildId: '1180000000000000000',
            channelId: '{{ sent.channelId }}',
            messageId: '{{ sent.messageId }}',
            content: 'Weekend soon!',
          },
        },
      ],
      edges: [
        { from: 'trigger', to: 'sent' },
        { from: 'sent', to: 'cond' },
        { from: 'cond', to: 'edited', branch: 'then' },
      ],
    });
    const weekdays8am = {
      days: ['monday', 'friday'],
      time: '08:00',
      timezone: 'Europe/Paris',
    };

    it('is valid with a schedule trigger and Discord reactions', () => {
      expect(validate(definition(weekdays8am))).toMatchObject({ valid: true });
    });

    it('is valid with a Discord trigger whose outputs feed Discord reactions', () => {
      const guildId = '1180000000000000000';
      const check = validate({
        nodes: [
          {
            id: 'trigger',
            type: 'trigger',
            service: 'discord',
            action: 'new_message',
            params: { guildId, keyword: 'deploy', channelId: '' },
          },
          {
            id: 'react',
            type: 'reaction',
            service: 'discord',
            reaction: 'add_reaction',
            params: {
              guildId: '{{ trigger.guildId }}',
              channelId: '{{ trigger.channelId }}',
              messageId: '{{ trigger.messageId }}',
              emoji: '🚀',
            },
          },
          {
            id: 'timeout',
            type: 'reaction',
            service: 'discord',
            reaction: 'timeout_member',
            params: {
              guildId,
              userId: '{{ trigger.authorId }}',
              minutes: 10,
              reason: 'Said {{ trigger.content }}',
            },
          },
        ],
        edges: [
          { from: 'trigger', to: 'react' },
          { from: 'react', to: 'timeout' },
        ],
      });
      expect(check).toMatchObject({ valid: true });
    });

    it('refuses a slash command name Discord would refuse', () => {
      const check = validate({
        nodes: [
          {
            id: 'trigger',
            type: 'trigger',
            service: 'discord',
            action: 'slash_command',
            params: { guildId: '1180000000000000000', command: 'Deploy Now' },
          },
          {
            id: 'dm',
            type: 'reaction',
            service: 'discord',
            reaction: 'send_dm',
            params: {
              guildId: '{{ trigger.guildId }}',
              userId: '{{ trigger.userId }}',
              content: 'Started',
            },
          },
        ],
        edges: [{ from: 'trigger', to: 'dm' }],
      });
      expect(check.valid).toBe(false);
    });

    it('is valid with a GitHub trigger whose outputs feed GitHub reactions', () => {
      const check = validate({
        nodes: [
          {
            id: 'trigger',
            type: 'trigger',
            service: 'github',
            action: 'push',
            params: { repo: 'octo-org/website', branch: 'main' },
          },
          {
            id: 'issue',
            type: 'reaction',
            service: 'github',
            reaction: 'create_issue',
            params: {
              repo: '{{ trigger.repo }}',
              title:
                'Review {{ trigger.headCommitMessage }} on {{ trigger.branch }}',
              body: 'See {{ trigger.compareUrl }}',
              labels: 'ci',
            },
          },
          {
            id: 'label',
            type: 'reaction',
            service: 'github',
            reaction: 'add_labels',
            params: {
              repo: '{{ trigger.repo }}',
              number: '{{ issue.number }}',
              labels: 'urgent',
            },
          },
        ],
        edges: [
          { from: 'trigger', to: 'issue' },
          { from: 'issue', to: 'label' },
        ],
      });
      expect(check).toMatchObject({ valid: true });
    });

    it('refuses a GitHub trigger on something that is not owner/name', () => {
      const check = validate({
        nodes: [
          {
            id: 'trigger',
            type: 'trigger',
            service: 'github',
            action: 'push',
            params: { repo: 'https://github.com/octo-org/website' },
          },
          {
            id: 'star',
            type: 'reaction',
            service: 'github',
            reaction: 'star_repo',
            params: { repo: '{{ trigger.repo }}' },
          },
        ],
        edges: [{ from: 'trigger', to: 'star' }],
      });
      expect(check.valid).toBe(false);
    });

    it('refuses a time zone, a time or days that the schedule does not know', () => {
      for (const params of [
        { ...weekdays8am, timezone: 'Mars/Olympus' },
        { ...weekdays8am, time: '25:00' },
        { ...weekdays8am, days: [] },
        { ...weekdays8am, days: ['monday', 'monday'] },
      ]) {
        const check = validate(definition(params));
        expect(check.valid).toBe(false);
      }
    });

    it('is valid with an Outlook trigger whose outputs feed Outlook reactions', () => {
      const check = validate({
        nodes: [
          {
            id: 'trigger',
            type: 'trigger',
            service: 'outlook_mail',
            action: 'new_email',
            params: { from: 'contoso.com', hasAttachment: 'yes' },
          },
          {
            id: 'forward',
            type: 'reaction',
            service: 'outlook_mail',
            reaction: 'forward_email',
            params: {
              messageId: '{{ trigger.messageId }}',
              to: 'accounting@example.com',
              comment: 'From {{ trigger.fromName }}',
            },
          },
          {
            id: 'archive',
            type: 'reaction',
            service: 'outlook_mail',
            reaction: 'move_email',
            params: { messageId: '{{ trigger.messageId }}', folder: 'archive' },
          },
        ],
        edges: [
          { from: 'trigger', to: 'forward' },
          { from: 'forward', to: 'archive' },
        ],
      });
      expect(check).toMatchObject({ valid: true });
    });

    it('is valid with both Gmail reactions, the reply answering the sent email', () => {
      const mail = {
        nodes: [
          {
            id: 'trigger',
            type: 'trigger',
            service: 'timer',
            action: 'schedule',
            params: weekdays8am,
          },
          {
            id: 'sent',
            type: 'reaction',
            service: 'gmail',
            reaction: 'send_email',
            params: {
              to: 'team@example.com',
              subject: 'Report of {{ trigger.date }}',
              body: 'Good morning',
            },
          },
          {
            id: 'reply',
            type: 'reaction',
            service: 'gmail',
            reaction: 'reply_to_email',
            params: {
              messageId: '{{ sent.messageId }}',
              body: 'Thread {{ sent.threadId }}',
            },
          },
        ],
        edges: [
          { from: 'trigger', to: 'sent' },
          { from: 'sent', to: 'reply' },
        ],
      };
      expect(validate(mail)).toMatchObject({ valid: true });
    });
  });
});
