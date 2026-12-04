'use client';
import { useDeganoCtx } from '@/context/DeganoContext';
import useLoadingCursor from '@/hooks/useLoadingCursor';
import {
  DrawerHeader,
  NavLink,
  Divider,
  Stack,
  Text,
  Title,
  Box,
  Group,
  Button,
  Modal,
  Select,
  Card,
  ActionIcon,
  Badge
} from '@mantine/core';
import { useRouter } from 'next/navigation';
import { useState, useEffect } from 'react';
import {
  IconPlus,
  IconTrash,
  IconFile,
  IconFileMusic,
  IconVideo,
  IconPhoto,
  IconFileTypePdf,
  IconFileText,
  IconFileZip,
  IconEye,
  IconPencil,
  IconNote
} from '@tabler/icons-react';
import { Image } from '@mantine/core';
import { formatPrice } from '@/utils/priceUtils';
import useNotification from '@/hooks/useNotification';
import { findMainCategorySync } from '@/utils/categoryUtils';
import { groupEquipmentByName } from '@/utils/equipmentGroupUtils';
import EquipmentNoteModal, { NoteUnit } from '@/components/EquipmentNoteModal/EquipmentNoteModal';
import RoleMultiSelect from '@/components/StaffRoles/RoleMultiSelect';
import { preloadStaffRoles } from '@/hooks/useStaffRoles';
import { format24Hour } from '@/utils/dateUtils';
import { getCleanFileName, getFileViewerUrl } from '@/utils/fileUtils';
import { openS3File } from '@/utils/s3Utils';
import { usePermissions } from '@/hooks/usePermissions';
import { obfuscatePhone } from '@/utils/roleUtils';
import { isRental } from '@/utils/eventKind';
import EquipmentChangeNotice from '@/components/EquipmentChangeNotice/EquipmentChangeNotice';
import EventVideos from '@/components/EventVideos/EventVideos';
import { videoExpiresAt } from '@/utils/eventVideos';
import { keepFileLists } from '@/utils/eventFileAppend';

interface FileItem {
  url: string;
  name: string;
  mimeType: string;
  uploadedAt: string;
}

interface StaffMember {
  employeeId: string;
  employeeName: string;
  rol: string; // para mostrar ("DJ / Sonidista")
  roleIds?: string[]; // roles del catálogo (definen el monto en Cobros)
}

const DrawerContent = () => {
  const { selectedEvent, setSelectedEvent } = useDeganoCtx();
  const router = useRouter();
  const setLoadingCursor = useLoadingCursor();
  const notify = useNotification();
  const { can, role } = usePermissions();
  const canViewPayments = can('canViewPayments');
  const files: FileItem[] = selectedEvent?.files || [];
  // Alquiler: sin Show ni Archivos (ver utils/eventKind)
  const rental = isRental(selectedEvent);
  // Videos: vienen en el mismo /api/getEvent con el que el calendario llena el drawer (0 requests extra)
  // Alquiler: sin videos
  const hasActiveVideos =
    !rental && !!selectedEvent?.folderId && (selectedEvent.videos ?? []).some((v) => v.status === 'active');
  const [isStaffModalOpen, setIsStaffModalOpen] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState<string | null>(null);
  // Roles en ESTE evento (los que muestra y cobra Cobros STAFF). Se precargan
  // con los del perfil. editingStaffIndex != null → el modal edita los roles de
  // alguien ya asignado. staffRol = texto para mostrar (o el viejo escrito a mano)
  const [staffRol, setStaffRol] = useState('');
  const [staffRoleIds, setStaffRoleIds] = useState<string[]>([]);
  const [editingStaffIndex, setEditingStaffIndex] = useState<number | null>(null);
  const [employees, setEmployees] = useState<any[]>([]);
  const [staffMembers, setStaffMembers] = useState<StaffMember[]>([]);
  const [categories, setCategories] = useState<any[]>([]);

  const capitalizeFirstLetter = (string: string) => {
    return string.charAt(0).toUpperCase() + string.slice(1);
  };

  // Fetch categories
  useEffect(() => {
    const fetchCategories = async () => {
      try {
        const response = await fetch('/api/categories');
        const data = await response.json();
        setCategories(data);
      } catch (error) {
        console.error('Error fetching categories:', error);
      }
    };
    fetchCategories();
  }, []);

  // Fetch employees for staff selection
  useEffect(() => {
    const fetchEmployees = async () => {
      try {
        const response = await fetch('/api/employees');
        const data = await response.json();
        // La API devuelve el array directamente
        if (Array.isArray(data)) {
          setEmployees(data);
        } else if (data.employees) {
          setEmployees(data.employees);
        }
      } catch (error) {
        console.error('Error fetching employees:', error);
      }
    };
    fetchEmployees();
  }, []);

  // Roles de STAFF: se piden al abrir el drawer, antes de abrir el modal de staff
  const canEditStaff = can('canEditEvents');
  useEffect(() => {
    if (canEditStaff) preloadStaffRoles();
  }, [canEditStaff]);

  // Load staff members from selectedEvent
  useEffect(() => {
    if (selectedEvent?.staff) {
      setStaffMembers(selectedEvent.staff);
    }
  }, [selectedEvent]);

  // Función para obtener el ícono según el tipo de archivo
  const getFileIcon = (mimeType: string, fileName: string) => {
    const size = 32;

    // Por MIME type
    if (mimeType?.startsWith('image/')) {
      return <IconPhoto size={size} />;
    }
    if (mimeType?.startsWith('video/')) {
      return <IconVideo size={size} />;
    }
    if (mimeType?.startsWith('audio/')) {
      return <IconFileMusic size={size} />;
    }
    if (mimeType === 'application/pdf') {
      return <IconFileTypePdf size={size} />;
    }

    // Por extensión de archivo
    const extension = fileName?.split('.').pop()?.toLowerCase();
    if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'].includes(extension || '')) {
      return <IconFileMusic size={size} />;
    }
    if (['mp4', 'avi', 'mov', 'wmv', 'flv', 'mkv'].includes(extension || '')) {
      return <IconVideo size={size} />;
    }
    if (
      ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(extension || '')
    ) {
      return <IconPhoto size={size} />;
    }
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(extension || '')) {
      return <IconFileZip size={size} />;
    }
    if (['txt', 'doc', 'docx'].includes(extension || '')) {
      return <IconFileText size={size} />;
    }

    return <IconFile size={size} />;
  };

  // Función para obtener preview de archivos de banda
  const getBandFilePreview = (fileUrl: string) => {
    if (!fileUrl) return null;

    const isImage = /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(fileUrl);
    const isPdf = /\.pdf$/i.test(fileUrl);
    const cleanName = getCleanFileName(fileUrl);

    return (
      <Box
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          cursor: 'pointer',
          maxWidth: '80px',
          gap: '4px'
        }}
        onClick={() => window.open(getFileViewerUrl(fileUrl), '_blank')}
      >
        <Card
          withBorder
          padding='xs'
          style={{
            width: '60px',
            height: '60px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            transition: 'transform 0.2s, box-shadow 0.2s'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.transform = 'scale(1.05)';
            e.currentTarget.style.boxShadow = '0 4px 8px rgba(0,0,0,0.15)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = 'scale(1)';
            e.currentTarget.style.boxShadow = '';
          }}
        >
          {isImage ? (
            <Image
              src={fileUrl}
              alt='Band file'
              fit='cover'
              style={{ width: '100%', height: '100%', borderRadius: '4px' }}
            />
          ) : isPdf ? (
            <IconFileTypePdf size={32} color='#FF0000' />
          ) : (
            <IconFile size={32} color='#888888' />
          )}
        </Card>
        <Text
          size='xs'
          style={{
            textAlign: 'center',
            wordBreak: 'break-word',
            fontSize: '10px',
            lineHeight: '1.2'
          }}
        >
          {cleanName}
        </Text>
      </Box>
    );
  };


  const closeStaffModal = () => {
    setIsStaffModalOpen(false);
    setSelectedEmployee(null);
    setStaffRol('');
    setStaffRoleIds([]);
    setEditingStaffIndex(null);
  };

  const openEditStaffRol = (index: number) => {
    setEditingStaffIndex(index);
    const current = staffMembers[index]?.rol || '';
    setStaffRol(current === 'Sin rol' ? '' : current);
    setStaffRoleIds(staffMembers[index]?.roleIds ?? []);
    setIsStaffModalOpen(true);
  };

  // Notas por equipo (para este evento). Se guardan al instante con un
  // endpoint que actualiza SOLO esa nota (no reenvía el array de equipos).
  const canEditNotes = can('canEditEvents');
  const [noteUnits, setNoteUnits] = useState<NoteUnit[] | null>(null);
  const saveEquipmentNote = async (unitId: string, note: string) => {
    try {
      setLoadingCursor(true);
      const response = await fetch('/api/eventEquipmentNote', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: selectedEvent?._id, equipmentId: unitId, note })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Error al guardar la nota');
      // La respuesta no trae los videos (getEvent los agrega al leer): se conservan
      setSelectedEvent((prev: any) => keepFileLists(data.event, prev));
      notify({ message: note.trim() ? 'Nota guardada' : 'Nota quitada' });
      return true;
    } catch (error: any) {
      notify({ type: 'defaultError', message: error?.message || 'Error al guardar la nota' });
      return false;
    } finally {
      setLoadingCursor(false);
    }
  };

  const handleSelectEmployee = (id: string | null) => {
    setSelectedEmployee(id);
    const employee = employees.find((emp) => emp._id === id);
    setStaffRol(employee?.rol || '');
    setStaffRoleIds(employee?.roleIds ?? []);
  };

  const saveStaff = async (updatedStaff: StaffMember[], successMessage: string) => {
    try {
      setLoadingCursor(true);
      const response = await fetch('/api/updateEvent', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          _id: selectedEvent?._id,
          staff: updatedStaff
        })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Error al actualizar');
      setStaffMembers(updatedStaff);
      // La respuesta no trae los videos (getEvent los agrega al leer): se conservan
      setSelectedEvent((prev: any) => keepFileLists(data.event, prev));
      closeStaffModal();
      notify({ message: successMessage });
    } catch (error) {
      notify({ type: 'defaultError' });
      console.error('Error saving staff:', error);
    } finally {
      setLoadingCursor(false);
    }
  };

  const handleSaveStaffModal = async () => {
    const rol = staffRol.trim();
    const roles = staffRoleIds.length ? { roleIds: staffRoleIds } : {};

    if (editingStaffIndex !== null) {
      const updatedStaff = staffMembers.map((member, i) =>
        i === editingStaffIndex ? { ...member, rol, roleIds: staffRoleIds } : member
      );
      await saveStaff(updatedStaff, 'Rol actualizado');
      return;
    }

    if (!selectedEmployee) {
      notify({
        type: 'defaultError',
        message: 'Por favor selecciona un empleado'
      });
      return;
    }

    const employee = employees.find((emp) => emp._id === selectedEmployee);
    if (!employee) return;

    // Verificar si el empleado ya está en el staff
    const alreadyAdded = staffMembers.some(
      (member) => member.employeeId === employee._id
    );
    if (alreadyAdded) {
      notify({
        type: 'defaultError',
        message: 'Este empleado ya está en el staff'
      });
      return;
    }

    const newStaffMember: StaffMember = {
      employeeId: employee._id,
      employeeName: employee.fullName,
      rol,
      ...roles
    };
    await saveStaff([...staffMembers, newStaffMember], 'Staff agregado correctamente');
  };

  const handleRemoveStaff = async (index: number) => {
    const updatedStaff = staffMembers.filter((_, i) => i !== index);
    setStaffMembers(updatedStaff);

    try {
      setLoadingCursor(true);
      const response = await fetch('/api/updateEvent', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          _id: selectedEvent?._id,
          staff: updatedStaff
        })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Error al actualizar');
      // La respuesta no trae los videos (getEvent los agrega al leer): se conservan
      setSelectedEvent((prev: any) => keepFileLists(data.event, prev));
      notify({ message: 'Staff eliminado correctamente' });
    } catch (error) {
      notify({ type: 'defaultError' });
      console.error('Error removing staff:', error);
    } finally {
      setLoadingCursor(false);
    }
  };

  console.log('selectedEvent:', selectedEvent);

  // Group equipment by main category
  const groupedEquipment =
    selectedEvent?.equipment?.reduce((acc: any, eq: any) => {
      let mainCategoryName = eq.mainCategoryName;

      // Si no tiene mainCategoryName, calcularlo usando la función recursiva
      if (!mainCategoryName && eq.categoryId && categories.length > 0) {
        const mainCategory = findMainCategorySync(eq.categoryId, categories);
        mainCategoryName = mainCategory?.name || 'Sin categoría';
      }

      // Fallback si aún no hay nombre
      if (!mainCategoryName) {
        mainCategoryName = 'Sin categoría';
      }

      if (!acc[mainCategoryName]) {
        acc[mainCategoryName] = [];
      }
      acc[mainCategoryName].push(eq);
      return acc;
    }, {}) || {};

  // Equipamiento "a tercerizar" (negativo, excede stock) agrupado por categoría
  const groupedExtraEquipment =
    (selectedEvent?.extraEquipment || []).reduce((acc: any, item: any) => {
      let mainCategoryName = item.mainCategoryName;
      if (!mainCategoryName && item.categoryId && categories.length > 0) {
        mainCategoryName = findMainCategorySync(item.categoryId, categories)?.name;
      }
      if (!mainCategoryName) mainCategoryName = 'Sin categoría';
      if (!acc[mainCategoryName]) acc[mainCategoryName] = [];
      acc[mainCategoryName].push(item);
      return acc;
    }, {}) || {};

  // Unión de categorías (reales + a tercerizar) para el render del drawer
  const allEquipmentCategories = Array.from(
    new Set([
      ...Object.keys(groupedEquipment),
      ...Object.keys(groupedExtraEquipment)
    ])
  );


  return (
    <>
      {/* HEADER PRINCIPAL */}
      <DrawerHeader>
        <Title order={2}>
          {selectedEvent?.type} - {selectedEvent?.lugar} <br />
          {selectedEvent?.company ? (
            <Text size='xl' mt='10px'>Empresa: {selectedEvent.company}</Text>
          ) : (
            ''
          )}
        </Title>
      </DrawerHeader>

      <Stack gap='xl' style={{ padding: '0 16px', marginBottom: '20px', paddingBottom: '50px' }}>
        <EquipmentChangeNotice event={selectedEvent} onEventUpdated={(ev) => setSelectedEvent((prev: any) => keepFileLists(ev, prev))} />
        {/* FECHA */}
        <Text size='sm' c='dimmed'>
          {(selectedEvent?.date || selectedEvent?.start)
            ? capitalizeFirstLetter(
                new Date(selectedEvent.date ?? selectedEvent.start!).toLocaleDateString('es-AR', {
                  weekday: 'long',
                  day: '2-digit',
                  month: 'long',
                  year: 'numeric'
                })
              )
            : 'N/A'}
        </Text>

        <Divider />

        {/* SECCIÓN: HORARIOS */}
        <Box>
          <Text fw={700} size='md' mb='sm'>
            Horarios
          </Text>
          <Stack gap='xs'>
            {/* Horario de inicio */}
            {(selectedEvent?.date || selectedEvent?.start) && (
              <Text size='sm'>
                <strong>Horario de inicio:</strong>{' '}
                {format24Hour(selectedEvent.date || selectedEvent.start)}
              </Text>
            )}

            {/* Horario de finalización */}
            {selectedEvent?.endDate && (
              <Text size='sm'>
                <strong>Horario de finalización:</strong>{' '}
                {format24Hour(selectedEvent.endDate)}
              </Text>
            )}

            {/* Horario de civil */}
            {selectedEvent?.civil && (
              <Text size='sm'>
                <strong>Horario de civil:</strong>{' '}
                {format24Hour(selectedEvent.civil)}
              </Text>
            )}

            {/* Horario de Iglesia */}
            {selectedEvent?.churchDate && (
              <Text size='sm'>
                <strong>Horario de Iglesia:</strong>{' '}
                {format24Hour(selectedEvent.churchDate)}
              </Text>
            )}

            {/* Horario de llegada Staff */}
            {selectedEvent?.staffArrivalTime && (
              <Text size='sm'>
                <strong>Horario de llegada Staff:</strong>{' '}
                {format24Hour(selectedEvent.staffArrivalTime)}
              </Text>
            )}

            {/* Horario de llegada equipamiento */}
            {selectedEvent?.equipmentArrivalTime && (
              <Text size='sm'>
                <strong>Horario de llegada equipamiento:</strong>{' '}
                {format24Hour(selectedEvent.equipmentArrivalTime)}
              </Text>
            )}
          </Stack>
        </Box>

        <Divider />

        {/* SECCIÓN: CANTIDAD DE PERSONAS */}
        <Box>
          <Text fw={700} size='md' mb='sm'>
            Cantidad de personas
          </Text>
          <Text size='sm'>{selectedEvent?.guests || '-'}</Text>
        </Box>

        <Divider />

        {/* SECCIÓN: CLIENTE */}
        <Box>
          <Text fw={700} size='md' mb='sm'>
            Cliente
          </Text>
          <Text size='sm'>
            {selectedEvent?.fullName}: {obfuscatePhone(selectedEvent?.phoneNumber, role, 'client')}
          </Text>
          <Text size='sm'>Rol: {selectedEvent?.rol}</Text>
          {selectedEvent?.email && (
            <Text size='sm' c='dimmed'>
              Mail: {selectedEvent.email}
            </Text>
          )}

          {/* CLIENTES EXTRAS */}
          {selectedEvent?.extraClients &&
            selectedEvent.extraClients.length > 0 && (
              <Stack gap='xs' mt='md'>
                {selectedEvent.extraClients.map((client, index) => (
                  <Box key={index}>
                    <Text size='sm'>
                      {client.fullName}: {obfuscatePhone(client.phoneNumber, role, 'client')}
                    </Text>
                    <Text size='xs' c='dimmed'>
                      Rol: {client.rol}
                    </Text>
                  </Box>
                ))}
              </Stack>
            )}
        </Box>

        <Divider />

        {/* SECCIÓN: MÁS INFORMACIÓN */}
        {selectedEvent?.moreData && (
          <>
            <Box>
              <Text fw={700} size='md' mb='sm'>
                Más Información
              </Text>
              <Text size='sm' style={{ whiteSpace: 'pre-wrap' }}>
                {selectedEvent.moreData}
              </Text>
            </Box>

            <Divider />
          </>
        )}

        {/* SECCIÓN: STAFF */}
        <Box>
          <Group justify='space-between' mb='sm'>
            <Text fw={700} size='md'>
              Staff
            </Text>
            {can('canEditEvents') && (
              <Button
                variant='light'
                size='xs'
                leftSection={<IconPlus size={14} />}
                onClick={() => setIsStaffModalOpen(true)}
              >
                Agregar
              </Button>
            )}
          </Group>
          {staffMembers.length > 0 ? (
            <Stack gap='xs'>
              {staffMembers.map((member, index) => (
                <Group key={index} justify='space-between'>
                  <Box>
                    <Text size='sm' fw={500}>
                      {member.employeeName} - {member.rol?.trim() || 'Sin rol'}
                    </Text>
                  </Box>
                  {can('canEditEvents') && (
                    <Group gap={4} wrap='nowrap'>
                      <ActionIcon
                        variant='subtle'
                        aria-label='Editar rol'
                        onClick={() => openEditStaffRol(index)}
                      >
                        <IconPencil size={16} />
                      </ActionIcon>
                      <ActionIcon
                        color='red'
                        variant='subtle'
                        onClick={() => handleRemoveStaff(index)}
                      >
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Group>
                  )}
                </Group>
              ))}
            </Stack>
          ) : (
            <Text size='sm' c='dimmed'>
              No hay staff asignado
            </Text>
          )}
        </Box>

        <Divider />

        {/* SECCIÓN: PRESUPUESTO */}
        {canViewPayments && (
          <>
            <Box>
              <Text fw={700} size='md' mb='sm'>
                Presupuesto
              </Text>

              {/* Presupuesto inicial */}
              {selectedEvent?.payment?.totalToPay != null && (
                <Text size='sm' mb={4}>
                  {formatPrice(Number(selectedEvent.payment.totalToPay))} - Presupuesto inicial
                </Text>
              )}

              {/* Anexos (suman al presupuesto) */}
              {selectedEvent?.payment?.annexes?.map((annex: any, idx: number) => (
                <Text key={annex.id || idx} size='sm' mb={4}>
                  {formatPrice(Number(annex.amount))} - {annex.description}
                </Text>
              ))}

              {/* Línea + Total (base + anexos) */}
              <Divider
                variant='dashed'
                size='sm'
                my='xs'
                style={{ borderColor: '#C9C9C9' }}
              />
              {(() => {
                const baseBudget = Number(selectedEvent?.payment?.totalToPay) || 0;
                const annexesSum = selectedEvent?.payment?.annexes?.reduce(
                  (sum: number, annex: any) => sum + Number(annex.amount), 0
                ) || 0;
                const totalBudget = baseBudget + annexesSum;

                // Collect all payments in order
                const allPayments: { amount: number; label: string }[] = [];
                if (selectedEvent?.payment?.upfrontAmount) {
                  const date = selectedEvent.payment.partialPaymentDate
                    ? new Date(selectedEvent.payment.partialPaymentDate).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })
                    : '';
                  allPayments.push({
                    amount: Number(selectedEvent.payment.upfrontAmount),
                    label: `Adelanto${date ? ` ${date}` : ''}`
                  });
                }
                if (selectedEvent?.payment?.subsequentPayments) {
                  selectedEvent.payment.subsequentPayments.forEach((p: any) => {
                    const date = p.date
                      ? new Date(p.date).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })
                      : '';
                    allPayments.push({
                      amount: Number(p.amount),
                      label: `${p.description || 'Pago'}${date ? ` ${date}` : ''}`
                    });
                  });
                }

                let runningBalance = totalBudget;

                return (
                  <>
                    <Text size='sm' fw={600} mb={4}>
                      {formatPrice(totalBudget)}
                    </Text>

                    {allPayments.map((p, idx) => {
                      runningBalance -= p.amount;
                      return (
                        <Box key={idx}>
                          <Text size='sm' c='red' mb={4}>
                            -{formatPrice(p.amount)} - ({p.label})
                          </Text>
                          <Divider
                            variant='dashed'
                            size='sm'
                            my='xs'
                            style={{ borderColor: '#C9C9C9' }}
                          />
                          <Text size='sm' fw={idx === allPayments.length - 1 ? 600 : 400} mb={4}>
                            {formatPrice(runningBalance)}
                          </Text>
                        </Box>
                      );
                    })}

                    {allPayments.length === 0 && (
                      <Text size='sm' c='dimmed' mb={4}>
                        Sin pagos registrados
                      </Text>
                    )}
                  </>
                );
              })()}

              {/* ARCHIVOS DE PRESUPUESTO (solo admin) */}
              {role === 'admin' && (() => {
                const files = selectedEvent?.payment?.budgetFiles
                  || (selectedEvent?.payment?.budgetFileUrl
                    ? [{ id: 'legacy', url: selectedEvent.payment.budgetFileUrl, fileName: getCleanFileName(selectedEvent.payment.budgetFileUrl) }]
                    : []);
                if (files.length === 0) return null;
                return (
                  <>
                    <Divider
                      variant='dashed'
                      size='sm'
                      my='md'
                      style={{ borderColor: '#C9C9C9' }}
                    />
                    <Text size='sm' fw={500} mb='xs'>
                      Archivos de presupuesto:
                    </Text>
                    {files.map((file: any) => (
                      <Group key={file.id} gap='xs' mb='xs'>
                        <IconFile size={16} />
                        <Text size='sm' style={{ flex: 1 }}>
                          {file.fileName}
                        </Text>
                        <ActionIcon
                          color='blue'
                          variant='light'
                          size='sm'
                          onClick={() => openS3File(file.url)}
                        >
                          <IconEye size={14} />
                        </ActionIcon>
                      </Group>
                    ))}
                  </>
                );
              })()}
            </Box>

            <Divider />
          </>
        )}

        {/* SECCIÓN: EQUIPAMIENTO */}
        <Box>
          <Text fw={700} size='md' mb='sm'>
            Equipamiento
          </Text>
          {allEquipmentCategories.length > 0 ? (
            <Stack gap='md'>
              {allEquipmentCategories.map((category) => {
                const equipmentByName = groupEquipmentByName(
                  groupedEquipment[category] || []
                );
                const extraItems = groupedExtraEquipment[category] || [];
                return (
                  <Box key={category}>
                    <Text fw={500} size='sm' tt='uppercase' mb='xs'>
                      {category}:
                    </Text>
                    <Stack gap={4} pl='md'>
                      {Object.entries(equipmentByName).map(([name, units]) => {
                        const quantity = units.length;
                        const withNote = units.filter((u: any) => u.note);
                        return (
                          <Box key={name}>
                            <Group gap={4} wrap='nowrap'>
                              <Text
                                size='sm'
                                style={canEditNotes ? { cursor: 'pointer' } : undefined}
                                onClick={canEditNotes ? () => setNoteUnits(units) : undefined}
                              >
                                {name}{quantity > 1 ? ` x ${quantity}` : ''}
                              </Text>
                              {canEditNotes && (
                                <ActionIcon
                                  size='xs'
                                  variant='subtle'
                                  color={withNote.length ? 'yellow' : 'gray'}
                                  onClick={() => setNoteUnits(units)}
                                  title={withNote.length ? 'Editar nota' : 'Agregar nota'}
                                >
                                  <IconNote size={13} />
                                </ActionIcon>
                              )}
                            </Group>
                            {withNote.map((u: any) => (
                              <Text
                                key={u._id}
                                size='11px'
                                c='yellow.3'
                                fs='italic'
                                pl='xs'
                                style={{
                                  whiteSpace: 'pre-wrap',
                                  wordBreak: 'break-word',
                                  cursor: canEditNotes ? 'pointer' : undefined
                                }}
                                onClick={canEditNotes ? () => setNoteUnits(units) : undefined}
                              >
                                📝 {quantity > 1 ? `${u.code || 'Sin código'}: ` : ''}{u.note}
                              </Text>
                            ))}
                          </Box>
                        );
                      })}
                      {extraItems.map((item: any, i: number) => (
                        <Text key={`extra-${i}`} size='sm' c='red'>
                          {item.name}{item.quantity > 1 ? ` x ${item.quantity}` : ''} (a tercerizar)
                        </Text>
                      ))}
                    </Stack>
                  </Box>
                );
              })}
            </Stack>
          ) : (
            <Text size='sm' c='dimmed'>
              No hay equipamiento asignado
            </Text>
          )}
        </Box>

        <Divider />

        {/* Alquiler: sin Show */}
        {!rental && (<>
        {/* SECCIÓN: SHOW EN VIVO */}
        <Box>
          <Text fw={700} size='md' mb='sm'>
            Show en vivo
          </Text>
          {selectedEvent?.bands && selectedEvent.bands.length > 0 ? (
            <Stack gap='md'>
              {selectedEvent.bands.map((band, index) => {
                // Combinar fileUrl singular (legacy) con fileUrls array
                const allFiles = [
                  ...((band as any).fileUrl ? [(band as any).fileUrl] : []),
                  ...(band.fileUrls || [])
                ];
                // Remover duplicados
                const uniqueFiles = [...new Set(allFiles)];

                return (
                  <Card key={index} withBorder padding='sm'>
                    <Group align='flex-start' gap='md' wrap='nowrap'>
                      {uniqueFiles.length > 0 && (
                        <Group gap='xs'>
                          {uniqueFiles.map((fileUrl, idx) => (
                            <div key={idx}>{getBandFilePreview(fileUrl)}</div>
                          ))}
                        </Group>
                      )}
                      <Box style={{ flex: 1 }}>
                        <Text fw={500} mb='xs'>
                          {band.bandName}
                        </Text>
                        {band.showTime && (
                          <Text size='sm' c='dimmed' mb='xs'>
                            Horario: {band.showTime}
                          </Text>
                        )}
                        {band.testTime && (
                          <Text size='sm' c='dimmed' mb='xs'>
                            Prueba de sonido: {band.testTime}
                          </Text>
                        )}
                        {band.bandInfo && (
                          <Text size='sm' mb='xs'>
                            {band.bandInfo}
                          </Text>
                        )}
                        {band.contacts && band.contacts.length > 0 && (
                          <Box mt='xs'>
                            <Text size='xs' fw={500}>
                              Contactos:
                            </Text>
                            {band.contacts.map((contact, idx) => (
                              <Text key={idx} size='xs'>
                                • {contact.name} - {contact.rol} -{' '}
                                {obfuscatePhone(contact.phone, role, 'show')}
                              </Text>
                            ))}
                          </Box>
                        )}
                      </Box>
                    </Group>
                  </Card>
                );
              })}
            </Stack>
          ) : (
            <Text size='sm' c='dimmed'>
              No hay shows en vivo programados
            </Text>
          )}
        </Box>

        <Divider />
        </>)}

        {/* Alquiler: sin Archivos */}
        {!rental && (<>
        {/* SECCIÓN: ARCHIVOS */}
        <Box>
          <Text fw={700} size='md' mb='sm'>
            Archivos
          </Text>
          {files.length > 0 ? (
            <Group gap='sm'>
              {files.map((file) => (
                <Card
                  key={file.url}
                  withBorder
                  padding='xs'
                  style={{
                    cursor: 'pointer',
                    width: '80px',
                    transition: 'transform 0.1s, box-shadow 0.1s'
                  }}
                  onClick={() => window.open(file.url, '_blank')}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.transform = 'scale(1.05)';
                    e.currentTarget.style.boxShadow =
                      '0 4px 8px rgba(0,0,0,0.1)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.transform = 'scale(1)';
                    e.currentTarget.style.boxShadow = '';
                  }}
                >
                  <Stack align='center' gap={4}>
                    {getFileIcon(file.mimeType, file.name)}
                    <Text
                      size='xs'
                      ta='center'
                      style={{
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        width: '100%'
                      }}
                    >
                      {file.name}
                    </Text>
                  </Stack>
                </Card>
              ))}
            </Group>
          ) : (
            <Text size='sm' c='dimmed'>
              No hay archivos adjuntos
            </Text>
          )}
          {hasActiveVideos && (
            <EventVideos
              readOnly
              folderId={selectedEvent!.folderId}
              initialVideos={selectedEvent!.videos}
              expiresAt={videoExpiresAt(selectedEvent!)}
              // Solo lectura: nunca sube, así que nunca pide carpeta
              ensureFolderId={async () => selectedEvent!.folderId!}
            />
          )}
        </Box>

        <Divider />
        </>)}

        {/* BOTÓN VER EVENTO */}
        <Button
          fullWidth
          size='md'
          onClick={() => {
            setLoadingCursor(true);
            // Obtener la ruta actual y los parámetros de búsqueda para poder volver
            const currentPath = window.location.pathname;
            const currentSearch = window.location.search;
            const fullPath = currentPath + currentSearch;
            router.push(
              `/event/${selectedEvent?._id}?from=${encodeURIComponent(
                fullPath
              )}`
            );
          }}
        >
          Ver Evento Completo
        </Button>
      </Stack>

      {/* MODAL: AGREGAR STAFF / EDITAR ROL */}
      <Modal
        opened={isStaffModalOpen}
        onClose={closeStaffModal}
        title={
          editingStaffIndex !== null
            ? `Rol de ${staffMembers[editingStaffIndex]?.employeeName ?? ''}`
            : 'Agregar Staff'
        }
      >
        <Stack gap='md'>
          {editingStaffIndex === null && (
            <Select
              label='Empleado'
              placeholder='Seleccionar empleado'
              data={employees.map((emp) => ({
                value: emp._id,
                label: `${emp.rol || 'Sin rol'} - ${emp.fullName}`
              }))}
              value={selectedEmployee}
              onChange={handleSelectEmployee}
              searchable
            />
          )}
          <RoleMultiSelect
            label='Rol en este evento'
            description='Uno o varios. Define el monto en Cobros STAFF.'
            value={staffRoleIds}
            legacyText={staffRol}
            onChange={(ids, label) => {
              setStaffRoleIds(ids);
              setStaffRol(label);
            }}
          />
          <Group justify='flex-end'>
            <Button variant='light' onClick={closeStaffModal}>
              Cancelar
            </Button>
            <Button onClick={handleSaveStaffModal}>
              {editingStaffIndex !== null ? 'Guardar' : 'Agregar'}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <EquipmentNoteModal
        units={noteUnits}
        onClose={() => setNoteUnits(null)}
        onApply={saveEquipmentNote}
        hint='Se guarda al instante.'
      />
    </>
  );
};
export default DrawerContent;
