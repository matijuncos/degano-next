'use client';
import { Center, Tooltip, UnstyledButton, Stack, rem } from '@mantine/core';
import {
  IconHome2,
  IconUser,
  IconLogout,
  IconCalendar,
  IconPlus,
  IconHome,
  IconListCheck,
  IconMusic,
  IconLayoutKanban,
  IconCash,
  IconReceipt,
  IconChartBar,
  IconMapPin
} from '@tabler/icons-react';
import degano from '../../assets/logo.png';
import classes from './Navbar.module.css';
import Image from 'next/image';
import { useRouter, usePathname } from 'next/navigation';
import { useDeganoCtx } from '@/context/DeganoContext';
import { useUser } from '@auth0/nextjs-auth0/client';
import useLoadingCursor from '@/hooks/useLoadingCursor';
import { useEffect } from 'react';
import { usePermissions } from '@/hooks/usePermissions';
import { useMyEmployee } from '@/hooks/useMyEmployee';

interface NavbarLinkProps {
  icon: typeof IconHome2;
  label: string;
  active?: boolean;
  onClick?(): void;
}

function NavbarLink({ icon: Icon, label, active, onClick }: NavbarLinkProps) {
  return (
    <Tooltip label={label} position='right' transitionProps={{ duration: 0 }}>
      <UnstyledButton
        onClick={onClick}
        className={classes.link}
        data-active={active || undefined}
      >
        <Icon style={{ width: rem(20), height: rem(20) }} stroke={1.5} />
      </UnstyledButton>
    </Tooltip>
  );
}

const linksList = [
  { icon: IconHome, label: 'Inicio', path: '/home' },
  { icon: IconCalendar, label: 'Calendario', path: '/calendar' },
  { icon: IconListCheck, label: 'Eventos', path: '/events' },
  { icon: IconUser, label: 'Clientes', path: '/clients' },
  { icon: IconPlus, label: 'Nuevo evento', path: '/new-event' },
  { icon: IconMusic, label: 'Géneros de música', path: '/genres' },
  { icon: IconMapPin, label: 'Lugares', path: '/lugares' },
  { icon: IconLayoutKanban, label: 'Comunicación interna', path: '/tableros' },
  { icon: IconCash, label: 'Cobros STAFF', path: '/cobros-staff' },
  { icon: IconReceipt, label: 'Mis cobros', path: '/mis-cobros' },
  { icon: IconChartBar, label: 'Estadísticas', path: '/estadisticas' }
];

function Navbar() {
  const router = useRouter();
  const { user } = useUser();
  const { can, isAdmin, isManager } = usePermissions();
  const { employee } = useMyEmployee();
  const { activeNavTab } = useDeganoCtx();
  const setLoadingCursor = useLoadingCursor();
  const pathname = usePathname();

  // Registrar el ingreso: vincula la cuenta de login con su registro de STAFF
  // por email. Si no hay ninguno con ese email, se crea una entrada de directorio
  // (isStaff:false) para poder sumar a esa persona a tableros y calendarios.
  useEffect(() => {
    if (user?.sub) fetch('/api/me', { method: 'POST' }).catch(() => {});
  }, [user?.sub]);

  // Desactivar loading cuando cambia la ruta
  useEffect(() => {
    setLoadingCursor(false);
  }, [pathname]);

  const handleOnClick = (route: string) => {
    if (pathname !== route) {
      setLoadingCursor(true);
      router.push(route);

      // Timeout de seguridad: quitar loading después de 5 segundos
      setTimeout(() => {
        setLoadingCursor(false);
      }, 5000);
    }
  };

  // Filtrar links según permisos
  const filteredLinksList = linksList.filter(link => {
    if (link.path === '/clients') {
      return can('canViewClients');
    }
    if (link.path === '/new-event') {
      return can('canCreateEvents');
    }
    // Lugares: lo ven admin y manager (solo el admin modifica)
    if (link.path === '/lugares') {
      return isAdmin || isManager;
    }
    // Estadísticas: solo admin
    if (link.path === '/estadisticas') {
      return isAdmin;
    }
    // Plata: solo admin
    if (link.path === '/cobros-staff') {
      return can('canEditPayments');
    }
    // Solo quien está vinculado a un registro de STAFF (no una entrada de directorio)
    if (link.path === '/mis-cobros') {
      return !!employee && employee.isStaff;
    }
    // Todos los demás links son accesibles para todos
    return true;
  });

  const links = user ? (
    filteredLinksList.map((link, index) => (
      <NavbarLink
        {...link}
        key={link.label}
        active={index === activeNavTab}
        onClick={() => handleOnClick(link.path)}
      />
    ))
  ) : (
    <></>
  );

  return (
    <nav className={classes.navbar}>
      <Center>
        <Image
          style={{ borderRadius: '100%', cursor: 'pointer' }}
          src={degano}
          alt='Next.js Logo'
          width={30}
          height={30}
          priority
          onClick={() => handleOnClick('/home')}
        />
      </Center>

      <div className={classes.navbarMain}>
        <Stack justify='center' gap={0}>
          {links}
        </Stack>
      </div>
      {user && (
        <Stack justify='center' gap={0}>
          <NavbarLink
            icon={IconLogout}
            label='Cerrar sesión'
            onClick={() => handleOnClick('/api/auth/logout')}
          />
        </Stack>
      )}
    </nav>
  );
}

export default Navbar;
