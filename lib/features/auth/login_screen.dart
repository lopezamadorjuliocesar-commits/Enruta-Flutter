import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import 'package:flutter/foundation.dart';

import '../../app/providers.dart';
import '../../services/device_link_service.dart';
import '../../services/remote_auth_service.dart';
import '../../sync/server_settings.dart';
import '../../domain/entities.dart';
import '../../core/config/app_config.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/numeric_pad.dart';
import '../../data/repositories/auth_repository.dart';
import '../../data/seed/demo_seed.dart';
import '../../domain/enums.dart';
import '../../domain/errors.dart';

/// A-03 · Acceso con **código de empresa + correo + PIN de 4 dígitos**. Con servidor configurado se valida contra la API pública
/// (PostgreSQL) desde cualquier red y se guarda la sesión; sin conexión entra solo una cuenta ya sincronizada; sin servidor (demo) usa las cuentas locales.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key, this.prefillUser});
  final String? prefillUser;
  @override
  ConsumerState<LoginScreen> createState() => _LoginState();
}

class _LoginState extends ConsumerState<LoginScreen> {
  final _company = TextEditingController();
  final _user = TextEditingController();
  final _server = TextEditingController();
  String? _notice;
  bool _editServer = false;
  String? _probeMessage;
  bool _probeOk = false;
  bool _probing = false;
  String _pin = '';
  String? _error;
  bool _busy = false;
  int _shake = 0;

  @override
  void initState() {
    super.initState();
    _user.text = widget.prefillUser ?? '';
    ref.read(dbProvider).getSetting('login.notice').then((v) async {
      // Aviso de por qué se cerró la sesión (el administrador cambió el PIN, desactivó al usuario…); se muestra una sola vez.
      if (v == null) return;
      await ref.read(dbProvider).setSetting('login.notice', null);
      if (mounted) setState(() => _notice = v);
    });
    ref.read(dbProvider).getSetting('login.company').then((v) {
      if (mounted && v != null && _company.text.isEmpty) {
        setState(() => _company.text = v);
      }
    });
  }

  @override
  void dispose() {
    _company.dispose();
    _user.dispose();
    _server.dispose();
    super.dispose();
  }

  bool get _ready =>
      _company.text.trim().isNotEmpty &&
      _user.text.trim().isNotEmpty &&
      _pin.length == 4 &&
      !_busy;

  Future<void> _submit() async {
    if (!_ready) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final pin = _pin;
    // Se capturan antes de iniciar sesión: al cambiar la sesión el router
    // redirige y esta pantalla se desmonta, pero la navegación debe ocurrir.
    final router = GoRouter.of(context);
    final db = ref.read(dbProvider);
    try {
      final permissionsSeen = await db.getSetting('permissions.seen') != null;
      final company = _company.text.trim().toUpperCase();
      final notifier = ref.read(sessionProvider.notifier);
      final typed = _server.text.trim();
      String? base = ref.read(apiBaseProvider);
      if (typed.isNotEmpty) {   // la URL escrita manda sobre la guardada (p. ej. cambió el túnel)
        final origin = normalizeApiOrigin(typed, allowInsecureHttp: kDebugMode);
        if (origin == null) throw const AuthException('auth.server', 'La URL del servidor no es válida. Debe empezar con https://');
        base = '$origin/api';
      }
      AppUser user;
      if (base == null) {
        user = await notifier.login(_company.text, _user.text, pin); // sin servidor: cuentas locales (demostración)
      } else {
        try {
          user = await notifier.loginRemote(_company.text, _user.text, pin, apiBase: base);
        } on RemoteAuthException catch (e) {
          // El servidor respondió que no (PIN cambiado, usuario desactivado, bloqueo…): NO se cae a la cuenta local.
          throw AuthException('auth.remote', e.message);
        } on RemoteUnavailable catch (e) {
          // Sin Internet: solo entra una cuenta que ya se sincronizó antes en este teléfono.
          if (!await ref.read(remoteAccountRepoProvider).hasSyncedAccount(_company.text, _user.text)) throw AuthException('auth.offline', '${e.message} La primera vez necesitas conexión para iniciar sesión.');
          user = await notifier.login(_company.text, _user.text, pin);
        }
      }
      await db.setSetting('login.company', company);
      router.go(
        user.role == UserRole.driver
            ? (permissionsSeen ? (ref.read(remoteSessionProvider) != null ? '/jornada' : '/ruta') : '/permissions')
            : '/negocio/entregas',
      );
    } on AuthException catch (e) {
      if (!mounted) return;
      if (e.code == 'auth.unverified') {
        context.go('/verify?user=${e.userId}');
      } else if (e.code == 'auth.pending') {
        context.go('/pending?user=${e.userId}');
      } else {
        setState(() {
          _error = e.message;
          _shake++;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = friendlyError(e);
          _shake++;
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
          _pin = '';
        });
      }
    }
  }

  void _fill(String user, String pin) => setState(() {
    _company.text = DemoAccounts.company;
    _user.text = user;
    _pin = pin;
    _error = null;
  });

  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.paddingOf(context).top;
    return Scaffold(
      body: Column(
        children: [
          Container(
            width: double.infinity,
            decoration: const BoxDecoration(
              color: AppColors.navy,
              borderRadius: BorderRadius.vertical(
                bottom: Radius.circular(Rd.xl),
              ),
            ),
            padding: EdgeInsets.fromLTRB(Sp.xl, top + Sp.xl, Sp.xl, Sp.xl),
            child: const Row(
              children: [
                TenantBadge('', size: 56),
                SizedBox(width: Sp.lg),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'EnRuta',
                        style: TextStyle(
                          color: Colors.white,
                          fontSize: 26,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                      Text(
                        'Entra con tu código de empresa, correo y PIN',
                        style: TextStyle(
                          color: AppColors.textOnDark,
                          height: 1.3,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 480),
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(20, 20, 20, 32),
                  keyboardDismissBehavior:
                      ScrollViewKeyboardDismissBehavior.onDrag,
                  children: [
                    TextField(
                      controller: _company,
                      textCapitalization: TextCapitalization.characters,
                      textInputAction: TextInputAction.next,
                      autofillHints: const [AutofillHints.organizationName],
                      onChanged: (_) => setState(() => _error = null),
                      decoration: const InputDecoration(
                        labelText: 'Código de empresa',
                        hintText: 'ENR-XXXX',
                        prefixIcon: Icon(Icons.business),
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _user,
                      autocorrect: false,
                      enableSuggestions: false,
                      keyboardType: TextInputType.emailAddress,
                      textInputAction: TextInputAction.done,
                      autofillHints: const [AutofillHints.email, AutofillHints.username],
                      onChanged: (_) => setState(() => _error = null),
                      decoration: const InputDecoration(
                        labelText: 'Correo electrónico',
                        hintText: 'tu@correo.com',
                        prefixIcon: Icon(Icons.alternate_email),
                      ),
                    ),
                    if (ref.watch(apiBaseProvider) == null || _editServer) ...[
                      const SizedBox(height: 12),
                      TextField(
                        controller: _server,
                        autocorrect: false,
                        enableSuggestions: false,
                        keyboardType: TextInputType.url,
                        textInputAction: TextInputAction.done,
                        onChanged: (_) => setState(() {
                          _error = null;
                          _probeMessage = null;
                        }),
                        decoration: InputDecoration(
                          labelText: ref.watch(apiBaseProvider) == null ? 'Servidor (solo la primera vez)' : 'Servidor (nueva URL)',
                          hintText: 'https://api.tu-dominio.com',
                          helperText: 'Te lo da tu administrador (PUBLIC_API_URL). Vacío = cuentas locales de demostración.',
                          prefixIcon: const Icon(Icons.cloud_outlined),
                        ),
                      ),
                      Wrap(children: [
                        TextButton.icon(
                          onPressed: _probing || _server.text.trim().isEmpty
                              ? null
                              : () async {
                                  setState(() => _probing = true);
                                  final r = await ref.read(serverSettingsProvider).test(_server.text);
                                  if (mounted) {
                                    setState(() {
                                      _probing = false;
                                      _probeOk = r.ok;
                                      _probeMessage = r.message;
                                    });
                                  }
                                },
                          icon: const Icon(Icons.network_check),
                          label: Text(_probing ? 'Probando…' : 'Probar conexión'),
                        ),
                      ]),
                      if (_probeMessage != null) Text(_probeMessage!, style: TextStyle(color: _probeOk ? AppColors.success : AppColors.error, fontSize: 13)),
                    ] else
                      Padding(
                        padding: const EdgeInsets.only(top: 8),
                        child: Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [
                          const Icon(Icons.cloud_done_outlined, size: 18, color: AppColors.textSecondary),
                          Text(Uri.tryParse(ref.watch(apiBaseProvider) ?? '')?.host ?? '', style: const TextStyle(color: AppColors.textSecondary, fontSize: 13)),
                          TextButton(onPressed: () => setState(() => _editServer = true), child: const Text('Cambiar servidor')),
                        ]),
                      ),
                    const SizedBox(height: 16),
                    const SectionTitle('PIN de 4 dígitos'),
                    const SizedBox(height: 8),
                    ShakeOnChange(
                      trigger: _shake,
                      child: DigitBoxes(
                        value: _pin,
                        length: 4,
                        mask: true,
                        error: _error != null,
                      ),
                    ),
                    if (_notice != null) ...[
                      const SizedBox(height: 12),
                      InfoBanner(_notice!, tone: Tone.warning),
                    ],
                    Reveal(
                      visible: _error != null,
                      child: Padding(
                        padding: const EdgeInsets.only(top: 10),
                        child: Semantics(
                          liveRegion: true,
                          child: InfoBanner(_error ?? '', tone: Tone.error),
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                    NumericPad(
                      enabled: !_busy,
                      onDigit: (d) {
                        if (_pin.length >= 4) return;
                        setState(() {
                          _pin += d;
                          _error = null;
                        });
                        if (_pin.length == 4) _submit();
                      },
                      onBackspace: () => setState(
                        () => _pin = _pin.isEmpty
                            ? ''
                            : _pin.substring(0, _pin.length - 1),
                      ),
                    ),
                    const SizedBox(height: 12),
                    PrimaryButton(
                      _busy ? 'Verificando…' : 'Entrar',
                      icon: Icons.login,
                      onPressed: _ready ? _submit : null,
                    ),
                    const SizedBox(height: 4),
                    Wrap(
                      alignment: WrapAlignment.spaceBetween,
                      children: [
                        TextButton(
                          onPressed: () => context.push('/recover'),
                          child: const Text('¿Olvidaste tu PIN?'),
                        ),
                        TextButton(
                          onPressed: () => context.push('/register'),
                          child: const Text('Crear cuenta con invitación'),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    const InfoBanner(
                      'Con Internet se valida con tu empresa desde cualquier red; sin conexión entra tu cuenta ya sincronizada.',
                      tone: Tone.success,
                      icon: Icons.offline_bolt,
                    ),
                    if (AppConfig.devToolsEnabled) ...[
                      const SizedBox(height: 16),
                      StateCard(
                        color: AppColors.amberSoft,
                        border: AppColors.amber,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Row(
                              children: [
                                Icon(Icons.science, color: AppColors.warning),
                                SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    'Modo demostración local',
                                    style: TextStyle(
                                      fontWeight: FontWeight.w800,
                                      color: AppColors.warning,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 4),
                            const Text(
                              'Cuentas ficticias de la empresa DEMO. Toca una para llenar el acceso.',
                              style: TextStyle(fontSize: 12.5),
                            ),
                            const SizedBox(height: 8),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                ActionChip(
                                  avatar: const Icon(
                                    Icons.local_shipping,
                                    size: 18,
                                  ),
                                  label: const Text('Conductor · chofer'),
                                  onPressed: () => _fill(
                                    DemoAccounts.driverUser,
                                    DemoAccounts.driverPin,
                                  ),
                                ),
                                ActionChip(
                                  avatar: const Icon(
                                    Icons.storefront,
                                    size: 18,
                                  ),
                                  label: const Text('Negocio · esperanza'),
                                  onPressed: () => _fill(
                                    DemoAccounts.client1User,
                                    DemoAccounts.client1Pin,
                                  ),
                                ),
                                ActionChip(
                                  avatar: const Icon(
                                    Icons.storefront,
                                    size: 18,
                                  ),
                                  label: const Text('Negocio · elsol'),
                                  onPressed: () => _fill(
                                    DemoAccounts.client2User,
                                    DemoAccounts.client2Pin,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 4),
                            Align(
                              alignment: Alignment.centerLeft,
                              child: TextButton.icon(
                                onPressed: () => context.push('/dev'),
                                icon: const Icon(Icons.build),
                                label: const Text('Herramientas de desarrollo'),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
