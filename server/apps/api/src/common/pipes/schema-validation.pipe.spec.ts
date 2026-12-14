import { loginSchema } from '../../modules/auth/dto/login.dto.js';
import { registerSchema } from '../../modules/auth/dto/register.dto.js';
import { toFieldErrors } from './schema-validation.pipe.js';

async function errorsOf(
  schema: typeof registerSchema | typeof loginSchema,
  input: unknown,
) {
  const result = await schema['~standard'].validate(input);
  if (!result.issues) throw new Error('expected the input to be rejected');
  return toFieldErrors(result.issues, input);
}

describe('toFieldErrors', () => {
  it('maps lengths to too_short and too_long with their limit', async () => {
    expect(
      await errorsOf(registerSchema, {
        email: 'ada@example.com',
        password: 'short',
      }),
    ).toEqual([{ path: '/password', code: 'too_short', params: { min: 10 } }]);
    expect(
      await errorsOf(registerSchema, {
        email: 'ada@example.com',
        password: 'x'.repeat(129),
      }),
    ).toEqual([{ path: '/password', code: 'too_long', params: { max: 128 } }]);
  });

  it('counts characters, not UTF-16 units', async () => {
    expect(
      await errorsOf(registerSchema, {
        email: 'ada@example.com',
        password: '🔑'.repeat(9),
      }),
    ).toEqual([{ path: '/password', code: 'too_short', params: { min: 10 } }]);
    const accepted = await registerSchema['~standard'].validate({
      email: 'ada@example.com',
      password: '🔑'.repeat(128),
    });
    expect(accepted.issues).toBeUndefined();
  });

  it('reports a missing field as required, whatever the schema expected there', async () => {
    expect(await errorsOf(loginSchema, {})).toEqual([
      { path: '/email', code: 'required' },
      { path: '/password', code: 'required' },
      { path: '/client', code: 'required' },
    ]);
  });

  it('reports a value of the wrong type', async () => {
    expect(
      await errorsOf(loginSchema, {
        email: 'ada@example.com',
        password: 42,
        client: 'web',
      }),
    ).toEqual([{ path: '/password', code: 'invalid_type' }]);
  });

  it('reports a bad email, a missing field, an unknown enum value and unknown fields', async () => {
    expect(
      await errorsOf(loginSchema, {
        email: 'nope',
        client: 'desktop',
        admin: true,
      }),
    ).toEqual([
      { path: '/email', code: 'invalid_format', params: { format: 'email' } },
      { path: '/password', code: 'required' },
      {
        path: '/client',
        code: 'invalid_value',
        params: { allowed: ['web', 'mobile'] },
      },
      { path: '/admin', code: 'unknown_field' },
    ]);
  });
});

describe('registerSchema', () => {
  it('trims and lower-cases the email, keeps the password as typed, defaults the locale', async () => {
    const result = await registerSchema['~standard'].validate({
      email: '  Ada@Example.COM ',
      password: ' correct horse ',
    });
    expect(result).toEqual({
      value: {
        email: 'ada@example.com',
        password: ' correct horse ',
        locale: 'en',
      },
    });
  });
});
