'use client';
import { withPageAuthRequired } from '@auth0/nextjs-auth0/client';
import Image from 'next/image';
import logo from '../../assets/logo.png';
import HomeTile from '@/components/HomeTile/HomeTile';
import {
  IconCalendar,
  IconCheckupList,
  IconLayoutKanban,
  IconListCheck,
  IconMusic,
  IconPlus,
  IconUser,
  IconUsers,
  IconVinyl,
  IconCash,
  IconReceipt,
  IconMapPin,
  IconChartBar
} from '@tabler/icons-react';
import NextEvents from '@/components/NextEvents/NextEvents';
import styles from './HomePage.module.css';
import { motion } from 'framer-motion';
import { useEffect } from 'react';
import useLoadingCursor from '@/hooks/useLoadingCursor';
import { usePermissions } from '@/hooks/usePermissions';
import { useMyEmployee } from '@/hooks/useMyEmployee';

const Home = () => {
  const setLoadingCursor = useLoadingCursor();
  const { role, permissions, isAdmin, isManager, isViewer } = usePermissions();
  const { employee } = useMyEmployee();
  const tiles = [
    {
      label: 'Calendario',
      path: '/calendar',
      Icon: IconCalendar
    },
    {
      label: 'Eventos',
      path: '/events',
      Icon: IconListCheck
    },
    // Mismos permisos que el menú: el viewer no ve clientes ni crea eventos
    ...(permissions?.canViewClients ? [{ label: 'Clientes', path: '/clients', Icon: IconUser }] : []),
    ...(permissions?.canCreateEvents ? [{ label: 'Crear Evento', path: '/new-event', Icon: IconPlus }] : []),
    {
      label: 'Administrar Stock',
      path: '/equipment',
      Icon: IconCheckupList
    },
    {
      label: 'Géneros de música',
      path: '/genres',
      Icon: IconMusic
    },
    {
      label: 'Staff',
      path: '/staff',
      Icon: IconUsers
    },
    {
      label: 'Bandas',
      path: '/bands',
      Icon: IconVinyl
    },
    // Lugares: lo ven admin y manager (solo el admin modifica)
    ...(isAdmin || isManager ? [{ label: 'Lugares', path: '/lugares', Icon: IconMapPin }] : []),
    {
      label: 'Comunicación interna',
      path: '/tableros',
      Icon: IconLayoutKanban
    },
    ...(isAdmin ? [{ label: 'Cobros STAFF', path: '/cobros-staff', Icon: IconCash }] : []),
    ...(employee?.isStaff ? [{ label: 'Mis cobros', path: '/mis-cobros', Icon: IconReceipt }] : []),
    // Estadísticas: solo admin (igual que el menú)
    ...(isAdmin ? [{ label: 'Estadísticas', path: '/estadisticas', Icon: IconChartBar }] : [])
  ];
  const itemVariants = {
    hidden: { x: -200, opacity: 0 },
    visible: {
      x: 0,
      opacity: 1,
      transition: {
        duration: 0.5
      }
    }
  };

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: 0.2
      }
    }
  };

  useEffect(() => {
    setLoadingCursor(false);
    console.log('🔐 ROL DEL USUARIO:', role);
    console.log('📋 Permisos:', permissions);
    console.log('👤 Es Admin:', isAdmin);
    console.log('👤 Es Manager:', isManager);
    console.log('👤 Es Viewer:', isViewer);
  }, [role, permissions, isAdmin, isManager, isViewer]);

  return (
    <>
      <div className={styles.page_container}>
        <motion.div
          initial='hidden'
          animate='visible'
          variants={itemVariants}
          className={styles.flex_container}
        >
          <div>
            <h1>Degano</h1>
            <h2>Shows & Events</h2>
          </div>
          <div
            style={{
              alignSelf: 'center',
              justifySelf: 'center',
              margin: 'auto'
            }}
          >
            <Image
              src={logo}
              alt='logo degano'
              width={200}
              height={200}
              priority
            />
          </div>
        </motion.div>
        <motion.div
          variants={containerVariants}
          initial='hidden'
          animate='visible'
          className={styles.grid_layout}
        >
          {tiles.map((tile) => (
            <HomeTile {...tile} key={tile.path} />
          ))}
          <div className={styles.next_events}>
            <h2>Proximos eventos</h2>
            <div
              style={{
                borderRadius: '20px',
                height: '100%'
              }}
            >
              <NextEvents />
            </div>
          </div>
        </motion.div>
      </div>
    </>
  );
};

export default withPageAuthRequired(Home);
