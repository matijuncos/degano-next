'use client';
import 'dayjs/locale/es';
import EditableData from '@/components/EditableData/EditableData';
import { normalizeCivil, hasCivilContent, CIVIL_INGRESO_FIELDS, CivilIngresoField } from '@/utils/civilCeremony';
import EditablePayments from '@/components/EditablePayments/EditablePayments';
import EquipmentTable from '@/components/EquipmentTable/EquipmentTable';
import Loader from '@/components/Loader/Loader';
import PDFActions from '@/components/PDFActions/PDFActions';
import GenerateRemitoButton from '@/components/RemitoRecibo/GenerateRemitoButton';
import useLoadingCursor from '@/hooks/useLoadingCursor';
import { useDeganoCtx } from '@/context/DeganoContext';
import { Band, EventModel } from '@/context/types';
import { withPageAuthRequired } from '@auth0/nextjs-auth0/client';
import { combineDateAndTime, toTimeString } from '@/utils/dateUtils';
import { DateValue, TimePicker } from '@mantine/dates';
import {
  Accordion,
  Box,
  Button,
  Container,
  Grid,
  Title,
  Divider,
  Flex,
  Switch,
  Tabs,
  Text,
  Card,
  Badge,
  Select,
  Input,
  Group,
  Textarea,
  ActionIcon,
  Center
} from '@mantine/core';
import {
  IconUserPlus,
  IconUserCheck,
  IconSearch,
  IconArrowLeft,
  IconPlus,
  IconPencil,
  IconGripVertical,
  IconTrash
} from '@tabler/icons-react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import React, { useEffect, useState, useMemo } from 'react';
import { useUser } from '@auth0/nextjs-auth0/client';
import FilesHandlerComponent from '@/components/FilesHandlerComponent/FilesHandlerComponent';
import EventVideos from '@/components/EventVideos/EventVideos';
import { videoExpiresAt } from '@/utils/eventVideos';
import { eventForPage } from '@/utils/eventScope';
import { keepFileLists } from '@/utils/eventFileAppend';
import { isRental } from '@/utils/eventKind';
import RentalBadge from '@/components/EventKindChooser/RentalBadge';
import ArrivalLeadWarning from '@/components/ArrivalLeadWarning/ArrivalLeadWarning';
import { DateConflictProvider, useEventSave } from '@/components/DateConflictModal/DateConflictProvider';
import EquipmentChangeNotice from '@/components/EquipmentChangeNotice/EquipmentChangeNotice';

// Pestañas que un alquiler no tiene
const RENTAL_HIDDEN_PAGE_TABS = ['bands', 'music', 'timing', 'files'];
import SpotifyTable from '@/components/SpotifyTable/SpotifyTable';
import BandList from '@/components/BandManager/BandList';
import EditableBand from '@/components/BandManager/EditableBand';
import MissingFieldsModal from '@/components/MissingFieldsModal/MissingFieldsModal';
import VenueMapsButton from '@/components/VenueMapsButton/VenueMapsButton';
import MusicFieldsModal from '@/components/MusicFieldsModal/MusicFieldsModal';
import useNotification from '@/hooks/useNotification';
import { detectMissingFields } from '@/utils/fieldUtils';
import useSWR from 'swr';
import { usePermissions } from '@/hooks/usePermissions';
import ProtectedAction from '@/components/ProtectedAction/ProtectedAction';
import { obfuscatePhone, getPermissions } from '@/utils/roleUtils';
import SortableTimingList from '@/components/TimingForm/SortableTimingList';

const AccordionSet = ({
  children,
  value
}: {
  children: JSX.Element | JSX.Element[];
  value: string;
}) => {
  return (
    <Accordion>
      <Accordion.Item value={value}>
        <Accordion.Control>{value}</Accordion.Control>
        <Accordion.Panel
          style={{
            backgroundColor: 'rgba(255, 255, 255, 0.02)'
          }}
        >
          <>{children}</>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
};

const MainInformation = ({
  selectedEvent,
  canEditEvents,
  role
}: {
  selectedEvent: EventModel | null;
  canEditEvents: boolean;
  role: any;
}) => {
  // Función para parsear fechas ISO sin conversión de zona horaria
  const parseISODate = (dateString: string | Date | null | undefined): Date | null => {
    if (!dateString) return null;
    if (dateString instanceof Date) return dateString;

    // Si es un string ISO (YYYY-MM-DD), parsearlo sin zona horaria
    const isoMatch = dateString.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      const [, year, month, day] = isoMatch;
      return new Date(Number(year), Number(month) - 1, Number(day));
    }

    // Fallback a conversión normal
    return new Date(dateString);
  };

  const [addingExtraClient, setAddingExtraClient] = useState(false);
  const [isNewExtraClient, setIsNewExtraClient] = useState(false);
  const [selectedExtraClientId, setSelectedExtraClientId] = useState<
    string | null
  >(null);
  const [extraClientData, setExtraClientData] = useState<{
    _id?: string;
    fullName: string;
    phoneNumber: string;
    email?: string;
    rol: string;
    age?: string;
    address?: string;
  }>({
    fullName: '',
    phoneNumber: '',
    email: '',
    rol: '',
    age: '',
    address: ''
  });
  const [validateExtra, setValidateExtra] = useState(false);
  const [clients, setClients] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [isMissingFieldsModalOpen, setIsMissingFieldsModalOpen] =
    useState(false);
  const { setSelectedEvent, updateEventInList } = useDeganoCtx();
  const saveEvent = useEventSave();

  // Solo puede editar teléfonos de cliente quien puede verlos (no ofuscados).
  // Evita que un manager guarde '****' pisando el teléfono real.
  const canEditClientPhone =
    canEditEvents && !!getPermissions(role)?.canViewClientPhones;
  const setLoadingCursor = useLoadingCursor();
  const notify = useNotification();

  const [confirmingArrival, setConfirmingArrival] = useState(false);

  // Estados para manejar fecha y hora por separado
  const [dateOnly, setDateOnly] = useState<DateValue>(
    selectedEvent?.date ? new Date(selectedEvent.date) : null
  );
  const [timeOnly, setTimeOnly] = useState<string>(
    selectedEvent?.date ? toTimeString(new Date(selectedEvent.date)) : ''
  );
  const [endDateOnly, setEndDateOnly] = useState<DateValue>(
    selectedEvent?.endDate ? new Date(selectedEvent.endDate) : null
  );
  const [endTimeOnly, setEndTimeOnly] = useState<string>(
    selectedEvent?.endDate ? toTimeString(new Date(selectedEvent.endDate)) : ''
  );
  const [staffArrivalDateOnly, setStaffArrivalDateOnly] = useState<DateValue>(
    parseISODate(selectedEvent?.staffArrivalDate)
  );
  const [equipmentArrivalDateOnly, setEquipmentArrivalDateOnly] = useState<DateValue>(
    parseISODate(selectedEvent?.equipmentArrivalDate)
  );

  // Fechas en pantalla = las GUARDADAS del evento. Se llama al cambiar el
  // evento y cuando un guardado NO se hizo (error, o se cerró la ventana de
  // choques sin resolver): los onSave ponen la fecha nueva antes de guardar y,
  // si no, la pantalla mostraría una fecha que en la base no cambió.
  const syncDateFields = () => {
    if (selectedEvent?.date) {
      setDateOnly(new Date(selectedEvent.date));
      setTimeOnly(toTimeString(new Date(selectedEvent.date)));
    }
    if (selectedEvent?.endDate) {
      setEndDateOnly(new Date(selectedEvent.endDate));
      setEndTimeOnly(toTimeString(new Date(selectedEvent.endDate)));
    }
    // Usar parseISODate para evitar problemas de zona horaria
    setStaffArrivalDateOnly(parseISODate(selectedEvent?.staffArrivalDate));
    setEquipmentArrivalDateOnly(parseISODate(selectedEvent?.equipmentArrivalDate));
  };

  // Sincronizar estados cuando cambia selectedEvent
  useEffect(() => {
    syncDateFields();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEvent?.date, selectedEvent?.endDate, selectedEvent?.staffArrivalDate, selectedEvent?.equipmentArrivalDate]);

  // Valida si la fecha/hora de fin es anterior a la de inicio
  const endBeforeStart = useMemo(() => {
    const start = combineDateAndTime(dateOnly, timeOnly);
    const end = combineDateAndTime(endDateOnly, endTimeOnly);
    if (!start || !end) return false;
    return end <= start;
  }, [dateOnly, timeOnly, endDateOnly, endTimeOnly]);

  // Calcular campos faltantes
  const missingFields = useMemo(
    () => detectMissingFields(selectedEvent),
    [selectedEvent]
  );
  const missingFieldsCount = missingFields.length;

  // Función para actualizar el evento
  // Regla 10: se manda SOLO `_id` + lo que cambia. Si un cambio de fechas
  // choca con otro evento, useEventSave abre la ventana para resolverlo.
  const updateEventData = async (updates: Partial<EventModel>) => {
    if (!selectedEvent) return;
    setLoadingCursor(true);
    notify({ loading: true });
    try {
      const result = await saveEvent({ _id: String(selectedEvent._id), ...updates });
      if (!result.ok) {
        syncDateFields(); // no se guardó: volver a las fechas guardadas
        if (result.cancelled) {
          if (result.error !== 'Cancelado') notify({ type: 'defaultError', message: result.error });
          return;
        }
        throw new Error(result.error || 'Error al actualizar');
      }
      const eventToUse = result.event || { ...selectedEvent, ...updates };
      // Las listas de archivos las maneja /api/eventFiles: se conservan las que se
      // muestran (esta respuesta puede ser anterior a una subida que terminó)
      setSelectedEvent((prev: any) => keepFileLists(eventToUse, prev));
      updateEventInList(eventToUse);
      notify();
    } catch (error) {
      syncDateFields();
      notify({
        title: 'Operación errónea',
        message: (error as Error)?.message || 'Algo salió mal, vuelve a intentarlo',
        color: 'red'
      });
      console.error('Error updating event:', error);
    } finally {
      setLoadingCursor(false);
    }
  };

  // Solo cargar clientes cuando se abre el formulario de agregar cliente extra
  useEffect(() => {
    if (addingExtraClient && clients.length === 0) {
      fetchClients();
    }
  }, [addingExtraClient]);

  const fetchClients = async () => {
    try {
      const response = await fetch('/api/getClients');
      const data = await response.json();
      if (data.clients) {
        setClients(data.clients);
      }
    } catch (error) {
      console.error('Error fetching clients:', error);
    }
  };

  const handleExtraInputChange = (e: any) => {
    setExtraClientData({
      ...extraClientData,
      [e.target.name]: e.target.value
    });
  };

  const handleExtraClientSelect = (clientId: string | null) => {
    setSelectedExtraClientId(clientId);
    setIsNewExtraClient(false);

    if (clientId) {
      const selectedClient = clients.find((client) => client._id === clientId);
      if (selectedClient) {
        setExtraClientData({
          _id: selectedClient._id,
          fullName: selectedClient.fullName,
          phoneNumber: selectedClient.phoneNumber,
          email: selectedClient.email,
          age: selectedClient.age || '',
          address: selectedClient.address || '',
          rol: extraClientData.rol || ''
        });
      }
    } else {
      setExtraClientData({
        fullName: '',
        phoneNumber: '',
        email: '',
        age: '',
        address: '',
        rol: ''
      });
    }
  };

  const validateExtraClientFields = () => {
    setValidateExtra(true);
    return !!(extraClientData.fullName && extraClientData.rol);
  };

  const handleAddExtraClient = async () => {
    if (!validateExtraClientFields()) return;
    if (!selectedEvent) return;

    setLoadingCursor(true);
    notify({ loading: true });

    try {
      const updatedExtraClients = [
        ...selectedEvent.extraClients,
        extraClientData
      ];
      const response = await fetch('/api/updateEvent', {
        method: 'PUT',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json'
        },
        // Solo _id + lo que cambia (regla 10): una copia vieja no pisa el resto
        body: JSON.stringify({ _id: selectedEvent._id, extraClients: updatedExtraClients })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Error al actualizar');
      const eventToUse = data.event || { ...selectedEvent, extraClients: updatedExtraClients };
      setSelectedEvent((prev: any) => keepFileLists(eventToUse, prev));
      updateEventInList(eventToUse);
      setAddingExtraClient(false);
      setExtraClientData({
        fullName: '',
        phoneNumber: '',
        email: '',
        rol: '',
        age: '',
        address: ''
      });
      setValidateExtra(false);
      setSelectedExtraClientId(null);
      notify({ message: 'Cliente extra agregado correctamente' });
    } catch (error) {
      notify({ type: 'defaultError' });
      console.error('Error adding extra client:', error);
    } finally {
      setLoadingCursor(false);
    }
  };

  const handleDeleteExtraClient = async (index: number) => {
    if (!selectedEvent) return;
    if (!window.confirm('¿Eliminar este cliente extra del evento?')) return;

    setLoadingCursor(true);
    notify({ loading: true });
    try {
      const updatedExtraClients = selectedEvent.extraClients.filter(
        (_, i) => i !== index
      );
      const response = await fetch('/api/updateEvent', {
        method: 'PUT',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        // Solo _id + lo que cambia (regla 10): una copia vieja no pisa el resto
        body: JSON.stringify({ _id: selectedEvent._id, extraClients: updatedExtraClients })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Error al actualizar');
      const eventToUse =
        data.event || { ...selectedEvent, extraClients: updatedExtraClients };
      setSelectedEvent((prev: any) => keepFileLists(eventToUse, prev));
      updateEventInList(eventToUse);
      notify({ message: 'Cliente extra eliminado' });
    } catch (error) {
      notify({ type: 'defaultError' });
      console.error('Error deleting extra client:', error);
    } finally {
      setLoadingCursor(false);
    }
  };

  const filteredClients = clients
    .filter(
      (client) =>
        client.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        client.phoneNumber.includes(searchTerm)
    )
    .filter(
      (client) =>
        !selectedEvent?.extraClients.some(
          (extra) => extra._id && extra._id === client._id
        )
    )
    .filter((client) => client.fullName !== selectedEvent?.fullName)
    .filter((client) => client.fullName && client.fullName.trim() !== '');

  const clientOptions = filteredClients
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
    .map((client) => ({
      value: client._id,
      label: `${client.fullName} - ${obfuscatePhone(client.phoneNumber, role, 'client')}`
    }));

  if (!selectedEvent) return null;
  // Confirmar una llegada del equipamiento de más de 3 días antes: se guarda SOLO
  // ese dato (cuerpo parcial). El servidor extiende la reserva y valida choques.
  // (El useState va arriba, antes de cualquier return: regla de hooks)
  const confirmArrival = async (key: string) => {
    if (!selectedEvent?._id) return;
    setConfirmingArrival(true);
    try {
      // Si la reserva extendida choca, useEventSave abre la ventana para resolverlo
      const result = await saveEvent({ _id: String(selectedEvent._id), equipmentArrivalConfirmedFor: key });
      if (!result.ok) {
        if (result.cancelled) {
          if (result.error !== 'Cancelado') notify({ type: 'defaultError', message: result.error });
          return;
        }
        throw new Error(result.error || 'No se pudo confirmar');
      }
      const eventToUse = result.event || { ...selectedEvent, equipmentArrivalConfirmedFor: key };
      setSelectedEvent((prev: any) => keepFileLists(eventToUse, prev));
      updateEventInList(eventToUse);
      notify({ message: 'Llegada confirmada: los equipos quedan reservados desde esa fecha' });
    } catch (error: any) {
      // Ej. 409: algún equipo ya está reservado en esos días
      notify({ type: 'defaultError', message: error?.message });
    } finally {
      setConfirmingArrival(false);
    }
  };

  return (
    <Flex direction='column' gap='8px' mt='8px'>
      {selectedEvent && canEditEvents && (
        <ArrivalLeadWarning event={selectedEvent} onConfirm={confirmArrival} loading={confirmingArrival} />
      )}
      {/* Botón para agregar campos faltantes */}
      {missingFieldsCount > 0 && canEditEvents && (
        <Button
          variant='light'
          color='blue'
          leftSection={<IconPlus size={16} />}
          onClick={() => setIsMissingFieldsModalOpen(true)}
          mb='md'
        >
          Agregar campos ({missingFieldsCount} campos incompletos)
        </Button>
      )}

      {/* SECCIÓN: DATOS DEL EVENTO */}
      <Text size='lg' fw={700} mb='md'>
        Datos del evento
      </Text>

      {/* Fechas en una línea */}
      <Group
        align='flex-start'
        gap='md'
        wrap='wrap'
        style={{ width: '100%' }}
      >
        <Box style={{ flex: 1, minWidth: '250px' }}>
          <EditableData disabled={!canEditEvents}
            type='dateOnly'
            property='date'
            title='Fecha de evento'
            value={dateOnly}
            onSave={(value) => {
              setDateOnly(value);
              if (value && timeOnly && selectedEvent) {
                const combined = combineDateAndTime(value, timeOnly);
                if (combined) {
                  updateEventData({ date: combined });
                }
              }
            }}
          />
        </Box>
        {selectedEvent.endDate && (
          <Box style={{ flex: 1, minWidth: '250px' }}>
            <EditableData disabled={!canEditEvents}
              type='dateOnly'
              property='endDate'
              title='Fecha finalización'
              value={endDateOnly}
              onSave={(value) => {
                setEndDateOnly(value);
                if (value && endTimeOnly && selectedEvent) {
                  const combined = combineDateAndTime(value, endTimeOnly);
                  if (combined) {
                    updateEventData({ endDate: combined });
                  }
                }
              }}
            />
          </Box>
        )}
      </Group>

      {/* Horarios en una línea */}
      <Group
        align='flex-start'
        gap='md'
        wrap='wrap'
        style={{ width: '100%' }}
      >
        <Box style={{ flex: 1, minWidth: '250px' }}>
          <EditableData disabled={!canEditEvents}
            type='timeOnly'
            property='date'
            title='Hora de inicio'
            value={timeOnly}
            onSave={(value) => {
              setTimeOnly(value);
              if (dateOnly && value && selectedEvent) {
                const combined = combineDateAndTime(dateOnly, value);
                if (combined) {
                  updateEventData({ date: combined });
                }
              }
            }}
          />
        </Box>
        {selectedEvent.endDate && (
          <Box style={{ flex: 1, minWidth: '250px' }}>
            <EditableData disabled={!canEditEvents}
              type='timeOnly'
              property='endDate'
              title='Hora de Finalización'
              value={endTimeOnly}
              onSave={(value) => {
                setEndTimeOnly(value);
                if (endDateOnly && value && selectedEvent) {
                  const combined = combineDateAndTime(endDateOnly, value);
                  const startCombined = combineDateAndTime(dateOnly, timeOnly);
                  if (combined && startCombined && combined > startCombined) {
                    updateEventData({ endDate: combined });
                  }
                }
              }}
            />
            {endBeforeStart && (
              <Text size='xs' c='red' mt='4px'>
                La fecha y hora de finalización es anterior a la de inicio
              </Text>
            )}
          </Box>
        )}
      </Group>

      {/* Horarios Iglesia y Civil */}
      {(selectedEvent.churchDate || selectedEvent.civil) && (
        <Group
          align='flex-start'
          gap='md'
          wrap='wrap'
          style={{ width: '100%' }}
        >
          {selectedEvent.churchDate && (
            <Box style={{ flex: 1, minWidth: '250px' }}>
              <EditableData disabled={!canEditEvents}
                type='text'
                property='churchDate'
                title='Hora de iglesia'
                value={selectedEvent.churchDate}
              />
            </Box>
          )}
          {selectedEvent.civil && (
            <Box style={{ flex: 1, minWidth: '250px' }}>
              <EditableData disabled={!canEditEvents}
                type='text'
                property='civil'
                title='Hora del civil'
                value={selectedEvent.civil}
              />
            </Box>
          )}
        </Group>
      )}

      <EditableData disabled={!canEditEvents}
        type='text'
        property='type'
        title='Tipo de evento'
        value={selectedEvent.type}
      />
      {selectedEvent.company && (
        <EditableData disabled={!canEditEvents}
          type='text'
          property='company'
          title='Empresa'
          value={selectedEvent.company}
        />
      )}
      {selectedEvent.guests && (
        <EditableData disabled={!canEditEvents}
          type='text'
          property='guests'
          title='Cantidad de Invitados'
          value={selectedEvent.guests}
        />
      )}

      <Divider my='md' />

      {/* SECCIÓN: UBICACIÓN */}
      <Text size='lg' fw={700} mb='md'>
        Ubicación
      </Text>
      <EditableData disabled={!canEditEvents}
        type='text'
        property='lugar'
        title='Lugar'
        value={selectedEvent.lugar}
      />
      <EditableData disabled={!canEditEvents}
        type='text'
        property='eventCity'
        title='Localidad'
        value={selectedEvent.eventCity}
      />
      <EditableData disabled={!canEditEvents}
        type='text'
        property='eventProvince'
        title='Provincia'
        value={selectedEvent.eventProvince || ''}
      />
      {selectedEvent.eventAddress && (
        <EditableData disabled={!canEditEvents}
          type='text'
          property='eventAddress'
          title='Dirección'
          value={selectedEvent.eventAddress}
        />
      )}
      {(selectedEvent.venueContactName || selectedEvent.venueContact) && (
        <EditableData disabled={!canEditEvents}
          type='text'
          property='venueContactName'
          title='Nombre contacto del lugar'
          value={selectedEvent.venueContactName || ''}
        />
      )}
      {(selectedEvent.venueContactPhone || selectedEvent.venueContact) && (
        <EditableData disabled={!canEditEvents}
          type='text'
          property='venueContactPhone'
          title='Teléfono de contacto'
          value={obfuscatePhone(
            selectedEvent.venueContactPhone || selectedEvent.venueContact || '',
            role,
            'show'
          )}
        />
      )}
      {selectedEvent.venueMapsUrl && (
        <>
          <EditableData disabled={!canEditEvents}
            type='text'
            property='venueMapsUrl'
            title='Ubicación (Google Maps)'
            value={selectedEvent.venueMapsUrl}
          />
          <VenueMapsButton url={selectedEvent.venueMapsUrl} />
        </>
      )}

      <Divider my='md' />

      {/* SECCIÓN: CLIENTE */}
      <Text size='lg' fw={700} mb='md'>
        Cliente
      </Text>
      <EditableData disabled={!canEditEvents}
        type='text'
        property='fullName'
        title='Nombre Cliente'
        value={selectedEvent.fullName}
      />
      <EditableData disabled={!canEditClientPhone}
        type='text'
        property='phoneNumber'
        title='Teléfono'
        value={obfuscatePhone(selectedEvent.phoneNumber, role, 'client')}
      />
      {selectedEvent.email && (
        <EditableData disabled={!canEditEvents}
          type='text'
          property='email'
          title='Email'
          value={selectedEvent.email}
        />
      )}
      {selectedEvent.rol && (
        <EditableData disabled={!canEditEvents}
          type='text'
          property='rol'
          title='Rol en el evento'
          value={selectedEvent.rol}
        />
      )}
      {selectedEvent.age && (
        <EditableData disabled={!canEditEvents}
          type='text'
          property='age'
          title='Edad'
          value={selectedEvent.age}
        />
      )}
      {selectedEvent.address && (
        <EditableData disabled={!canEditEvents}
          type='text'
          property='address'
          title='Dirección'
          value={selectedEvent.address}
        />
      )}

      {/* Clientes Extras */}
      {selectedEvent.extraClients.length > 0 &&
        selectedEvent.extraClients.map((client, index) => (
          <React.Fragment key={`extra-client-${index}`}>
            <Flex justify='flex-end' align='center' mt='sm'>
              <ProtectedAction requiredPermission='canEditEvents'>
                <Button
                  size='compact-xs'
                  variant='subtle'
                  color='red'
                  leftSection={<IconTrash size={14} />}
                  onClick={() => handleDeleteExtraClient(index)}
                >
                  Eliminar cliente extra {index + 1}
                </Button>
              </ProtectedAction>
            </Flex>
            <EditableData disabled={!canEditEvents}
              type='text'
              property={`extraClients.${index}.fullName`}
              title={`Nombre Cliente Extra ${index + 1}`}
              value={client.fullName}
            />
            <EditableData disabled={!canEditClientPhone}
              type='text'
              property={`extraClients.${index}.phoneNumber`}
              title={`Teléfono Cliente Extra ${index + 1}`}
              value={obfuscatePhone(client.phoneNumber, role, 'client')}
            />
            {client.email && (
              <EditableData disabled={!canEditEvents}
                type='text'
                property={`extraClients.${index}.email`}
                title={`Email Cliente Extra ${index + 1}`}
                value={client.email}
              />
            )}
            {client.rol && (
              <EditableData disabled={!canEditEvents}
                type='text'
                property={`extraClients.${index}.rol`}
                title={`Rol Cliente Extra ${index + 1}`}
                value={client.rol}
              />
            )}
            {client.age && (
              <EditableData disabled={!canEditEvents}
                type='text'
                property={`extraClients.${index}.age`}
                title={`Edad Cliente Extra ${index + 1}`}
                value={client.age}
              />
            )}
            {client.address && (
              <EditableData disabled={!canEditEvents}
                type='text'
                property={`extraClients.${index}.address`}
                title={`Dirección Cliente Extra ${index + 1}`}
                value={client.address}
              />
            )}
          </React.Fragment>
        ))}

      {/* Botón para agregar cliente extra */}
      <ProtectedAction requiredPermission='canEditEvents'>
        <Button
          variant='light'
          leftSection={<IconUserPlus size={16} />}
          onClick={() => {
            setAddingExtraClient(true);
            setSelectedExtraClientId(null);
            setIsNewExtraClient(false);
            setExtraClientData({
              fullName: '',
              phoneNumber: '',
              email: '',
              age: '',
              address: '',
              rol: ''
            });
            setValidateExtra(false);
          }}
          mt='md'
        >
          Agregar cliente extra
        </Button>
      </ProtectedAction>

      {/* Formulario para agregar cliente extra */}
      {addingExtraClient && (
        <Card mt='md' withBorder padding='lg'>
          <Card shadow='sm' padding='md' radius='md' withBorder mb='md'>
            <Group justify='space-between' mb='md'>
              <Text fw={500}>
                {isNewExtraClient
                  ? 'Crear Nuevo Cliente Extra'
                  : 'Seleccionar Cliente Extra'}
              </Text>
              <Badge
                color={isNewExtraClient ? 'blue' : 'green'}
                variant='light'
                leftSection={
                  isNewExtraClient ? (
                    <IconUserPlus size={14} />
                  ) : (
                    <IconUserCheck size={14} />
                  )
                }
              >
                {isNewExtraClient ? 'Nuevo Cliente Extra' : 'Cliente Existente'}
              </Badge>
            </Group>

            {!isNewExtraClient && (
              <>
                <Select
                  placeholder='Buscar cliente existente...'
                  data={clientOptions}
                  value={selectedExtraClientId}
                  onChange={handleExtraClientSelect}
                  searchable
                  clearable
                  leftSection={<IconSearch size={16} />}
                  mb='md'
                />

                {selectedExtraClientId && (
                  <Card withBorder p='sm' bg='gray.7' color='white'>
                    <Text size='sm' mb='xs'>
                      Cliente seleccionado:
                    </Text>
                    <Box pl='md'>
                      <Text fw={500}>{extraClientData.fullName}</Text>
                      <Text size='sm'>
                        Teléfono: {obfuscatePhone(extraClientData.phoneNumber, role, 'client')}
                      </Text>
                    </Box>
                  </Card>
                )}
              </>
            )}
            <Group>
              {!isNewExtraClient && (
                <Button
                  variant='outline'
                  leftSection={<IconUserPlus size={16} />}
                  style={{ marginTop: '8px' }}
                  onClick={() => {
                    setIsNewExtraClient(true);
                    setSelectedExtraClientId(null);
                    setExtraClientData({
                      fullName: '',
                      phoneNumber: '',
                      email: '',
                      age: '',
                      address: '',
                      rol: ''
                    });
                  }}
                  size='sm'
                >
                  Crear Nuevo Cliente Extra
                </Button>
              )}

              {isNewExtraClient && (
                <Button
                  variant='outline'
                  leftSection={<IconUserCheck size={16} />}
                  onClick={() => {
                    setIsNewExtraClient(false);
                    setSelectedExtraClientId(null);
                    setExtraClientData({
                      fullName: '',
                      phoneNumber: '',
                      email: '',
                      age: '',
                      address: '',
                      rol: ''
                    });
                  }}
                  size='sm'
                >
                  Seleccionar Existente
                </Button>
              )}
            </Group>
          </Card>

          <Flex direction='column' gap='md'>
            <Input
              placeholder='Nombre y Apellido *'
              name='fullName'
              error={validateExtra && !extraClientData.fullName}
              value={extraClientData.fullName}
              onChange={handleExtraInputChange}
              disabled={!isNewExtraClient && !selectedExtraClientId}
            />
            <Input
              placeholder='Teléfono'
              name='phoneNumber'
              value={extraClientData.phoneNumber}
              onChange={handleExtraInputChange}
              disabled={!isNewExtraClient && !selectedExtraClientId}
            />
            <Input
              placeholder='Email'
              name='email'
              value={extraClientData.email}
              onChange={handleExtraInputChange}
              disabled={!isNewExtraClient && !selectedExtraClientId}
            />
            <Input
              placeholder='Edad'
              name='age'
              value={extraClientData.age}
              onChange={handleExtraInputChange}
              disabled={!isNewExtraClient && !selectedExtraClientId}
            />
            <Input
              placeholder='Dirección'
              name='address'
              value={extraClientData.address}
              onChange={handleExtraInputChange}
              disabled={!isNewExtraClient && !selectedExtraClientId}
            />
            <Input
              placeholder='Rol en el evento *'
              name='rol'
              error={validateExtra && !extraClientData.rol}
              value={extraClientData.rol}
              onChange={handleExtraInputChange}
            />
          </Flex>

          <Group mt='md'>
            <Button onClick={handleAddExtraClient}>
              Confirmar cliente extra
            </Button>
            <Button
              variant='light'
              color='gray'
              onClick={() => setAddingExtraClient(false)}
            >
              Cancelar
            </Button>
          </Group>
        </Card>
      )}

      <Divider my='md' />

      {/* SECCIÓN: STAFF */}
      {(selectedEvent.staff ||
        selectedEvent.staffArrivalTime ||
        selectedEvent.equipmentArrivalTime) && (
        <>
          <Text size='lg' fw={700} mb='md'>
            Staff
          </Text>
          {selectedEvent.staff &&
            selectedEvent.staff.map((staffMember, index) => (
              <Group
                align='flex-start'
                gap='md'
                wrap='wrap'
                style={{ width: '100%' }}
                key={`staff-member-${index}`}
              >
                <Box style={{ flex: 1, minWidth: '250px' }}>
                  <EditableData disabled={!canEditEvents}
                    type='text'
                    property={`staff.${index}.employeeName`}
                    title={`Miembro staff ${index + 1}`}
                    value={staffMember.employeeName}
                  />
                </Box>
                <Box style={{ flex: 1, minWidth: '250px' }}>
                  <EditableData disabled={!canEditEvents}
                    type='text'
                    property={`staff.${index}.rol`}
                    title={`Rol miembro staff ${index + 1}`}
                    value={staffMember.rol}
                  />
                </Box>
              </Group>
            ))}
          {(staffArrivalDateOnly || equipmentArrivalDateOnly) && (
            <Grid>
              {staffArrivalDateOnly && (
                <Grid.Col span={{ base: 12, sm: 6 }}>
                  <EditableData disabled={!canEditEvents}
                    type='dateOnly'
                    property='staffArrivalDate'
                    title='Fecha llegada staff'
                    value={staffArrivalDateOnly}
                    onSave={(value) => {
                      setStaffArrivalDateOnly(value);
                      if (value) {
                        updateEventData({ staffArrivalDate: value });
                      }
                    }}
                  />
                </Grid.Col>
              )}
              {equipmentArrivalDateOnly && (
                <Grid.Col span={{ base: 12, sm: 6 }}>
                  <EditableData disabled={!canEditEvents}
                    type='dateOnly'
                    property='equipmentArrivalDate'
                    title='Fecha llegada equipamiento'
                    value={equipmentArrivalDateOnly}
                    onSave={(value) => {
                      setEquipmentArrivalDateOnly(value);
                      if (value) {
                        updateEventData({ equipmentArrivalDate: value });
                      }
                    }}
                  />
                </Grid.Col>
              )}
            </Grid>
          )}
          {(selectedEvent.staffArrivalTime ||
            selectedEvent.equipmentArrivalTime) && (
            <Grid>
              {selectedEvent.staffArrivalTime && (
                <Grid.Col span={{ base: 12, sm: 6 }}>
                  <EditableData disabled={!canEditEvents}
                    type='text'
                    property='staffArrivalTime'
                    title='Horario llegada staff'
                    value={selectedEvent.staffArrivalTime}
                  />
                </Grid.Col>
              )}
              {selectedEvent.equipmentArrivalTime && (
                <Grid.Col span={{ base: 12, sm: 6 }}>
                  <EditableData disabled={!canEditEvents}
                    type='text'
                    property='equipmentArrivalTime'
                    title='Horario llegada equipamiento'
                    value={selectedEvent.equipmentArrivalTime}
                  />
                </Grid.Col>
              )}
            </Grid>
          )}
        </>
      )}

      {/* Modal para agregar campos faltantes */}
      <MissingFieldsModal
        opened={isMissingFieldsModalOpen}
        onClose={() => setIsMissingFieldsModalOpen(false)}
        selectedEvent={selectedEvent}
        onSave={updateEventData}
      />
      {/* </Grid.Col> */}
    </Flex>
  );
};
const MusicInformation = ({
  selectedEvent,
  onOpenMusicModal,
  canEditEvents
}: {
  selectedEvent: EventModel | null;
  onOpenMusicModal: () => void;
  canEditEvents: boolean;
}) => {
  const { setSelectedEvent, updateEventInList } = useDeganoCtx();
  const notify = useNotification();
  const setLoadingCursor = useLoadingCursor();

  if (!selectedEvent) return null;

  // Helper function to check if a ceremony has any content
  const hasCeremonyContent = (ceremony: any) => {
    if (!ceremony) return false;
    const hasMainFields =
      ceremony.ingreso || ceremony.firmas || ceremony.salida;
    const hasOtros = ceremony.otros && ceremony.otros.length > 0;
    return hasMainFields || hasOtros;
  };

  const emptyCeremony = { ingreso: '', firmas: '', salida: '', otros: [] };
  // Civil normalizada: eventos viejos muestran su ingreso único como "Ingreso novios"
  const civil = normalizeCivil(selectedEvent.ceremoniaCivil);

  // Persiste el evento completo con los cambios dados. Reutilizado por los
  // borrados de ítems individuales dentro de cada momento.
  const persistEventUpdate = async (
    updates: Partial<EventModel>,
    successMsg: string
  ) => {
    const updatedEvent = { ...selectedEvent, ...updates };
    setLoadingCursor(true);
    notify({ loading: true });
    try {
      const res = await fetch(`/api/updateEvent?id=${new Date().toISOString()}`, {
        method: 'PUT',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        // Solo _id + lo que cambia (regla 10)
        body: JSON.stringify({ _id: selectedEvent._id, ...updates })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al eliminar');
      const ev = data.event || updatedEvent;
      setSelectedEvent((prev: any) => keepFileLists(ev, prev));
      updateEventInList(ev);
      notify({ message: successMsg });
    } catch (e) {
      notify({ type: 'defaultError' });
      console.error('Error updating moment:', e);
    } finally {
      setLoadingCursor(false);
    }
  };

  // Elimina UN ítem (canción/entrada) dentro de un momento que es un array
  // (welcomeSongs, vals, customMoments, ambienceMusic, etc.), por índice.
  const deleteMomentItem = async (
    property: keyof EventModel,
    index: number,
    label: string
  ) => {
    if (!window.confirm(`¿Eliminar "${label}"?`)) return;
    const arr = [...(((selectedEvent as any)[property] as any[]) || [])];
    arr.splice(index, 1);
    await persistEventUpdate(
      { [property]: arr } as Partial<EventModel>,
      'Elemento eliminado'
    );
  };

  // Elimina un campo suelto de una ceremonia (ingreso/firmas/salida) → vacío.
  // La civil se normaliza: un evento viejo pasa su ingreso único a "novios".
  const clearCeremonyField = async (
    ceremonyKey: 'ceremoniaCivil' | 'ceremoniaExtra',
    field: 'ingreso' | 'firmas' | 'salida' | CivilIngresoField,
    label: string
  ) => {
    if (!window.confirm(`¿Eliminar "${label}"?`)) return;
    const current = (
      ceremonyKey === 'ceremoniaCivil'
        ? normalizeCivil(selectedEvent.ceremoniaCivil)
        : selectedEvent[ceremonyKey] || emptyCeremony
    ) as any;
    await persistEventUpdate(
      { [ceremonyKey]: { ...current, [field]: '' } } as Partial<EventModel>,
      'Elemento eliminado'
    );
  };

  // Elimina una entrada del array "otros" de una ceremonia, por índice.
  const deleteCeremonyOtro = async (
    ceremonyKey: 'ceremoniaCivil' | 'ceremoniaExtra',
    index: number,
    label: string
  ) => {
    if (!window.confirm(`¿Eliminar "${label}"?`)) return;
    const current = (selectedEvent[ceremonyKey] || emptyCeremony) as any;
    const otros = [...(current.otros || [])];
    otros.splice(index, 1);
    await persistEventUpdate(
      { [ceremonyKey]: { ...current, otros } } as Partial<EventModel>,
      'Elemento eliminado'
    );
  };

  // Encabezado de momento (el borrado ahora es por ítem, no por sección)
  const momentTitle = (label: string) => (
    <Text fw={700} size='m' c='dimmed' mb='xs'>
      {label}
    </Text>
  );

  // Tachito rojo para borrar un ítem individual (solo si puede editar)
  const deleteItemButton = (onDelete: () => void) =>
    canEditEvents ? (
      <ActionIcon
        color='red'
        variant='subtle'
        size='sm'
        onClick={onDelete}
        title='Eliminar'
        style={{ flexShrink: 0 }}
      >
        <IconTrash size={16} />
      </ActionIcon>
    ) : null;

  // Variante para bloques de varios campos: tacho absoluto en la esquina
  // superior derecha (no ocupa espacio en el flujo). El Box padre debe ser
  // position: relative.
  const cornerDeleteButton = (onDelete: () => void) =>
    canEditEvents ? (
      <ActionIcon
        color='red'
        variant='subtle'
        size='sm'
        onClick={onDelete}
        title='Eliminar'
        style={{ position: 'absolute', top: 4, right: 0 }}
      >
        <IconTrash size={16} />
      </ActionIcon>
    ) : null;

  return (
    <Flex direction='column' gap='8px' mt='8px'>
      {/* Botón para editar campos de música */}
      {canEditEvents && (
        <Button
          variant='light'
          size='sm'
          mb='md'
          leftSection={<IconPencil size={16} />}
          onClick={onOpenMusicModal}
        >
          Editar campos de música
        </Button>
      )}

      {/* Canciones de ingreso */}
      {selectedEvent.welcomeSongs && selectedEvent.welcomeSongs.length > 0 && (
        <Box>
          {momentTitle('Canciones de ingreso')}
          {selectedEvent.welcomeSongs.map((song, index) => (
            <Flex key={`welcome-${index}`} align='center' gap='4px'>
              <Box style={{ flex: 1, minWidth: 0 }}>
                <EditableData disabled={!canEditEvents}
                  type='text'
                  property={`welcomeSongs[${index}]`}
                  title={`Tema ${index + 1}`}
                  value={song}
                />
              </Box>
              {deleteItemButton(() =>
                deleteMomentItem('welcomeSongs', index, `Tema ${index + 1}`)
              )}
            </Flex>
          ))}
        </Box>
      )}

      {/* Canción de rosas */}
      {selectedEvent.walkIn && selectedEvent.walkIn.length > 0 && (
        <Box>
          {momentTitle('Canción de rosas')}
          {selectedEvent.walkIn.map((song, index) => (
            <Flex key={`walkin-${index}`} align='center' gap='4px'>
              <Box style={{ flex: 1, minWidth: 0 }}>
                <EditableData disabled={!canEditEvents}
                  type='text'
                  property={`walkIn[${index}]`}
                  title={`Tema ${index + 1}`}
                  value={song}
                />
              </Box>
              {deleteItemButton(() =>
                deleteMomentItem('walkIn', index, `Tema ${index + 1}`)
              )}
            </Flex>
          ))}
        </Box>
      )}

      {/* Ceremonia Civil */}
      {hasCivilContent(selectedEvent.ceremoniaCivil) && (
          <Box>
            {momentTitle('Ceremonia Civil')}
            {CIVIL_INGRESO_FIELDS.map(({ key, label }) =>
              civil[key] ? (
                <Flex key={key} align='center' gap='4px'>
                  <Box style={{ flex: 1, minWidth: 0 }}>
                    <EditableData disabled={!canEditEvents}
                      type='text'
                      property={`ceremoniaCivil.${key}`}
                      title={label}
                      value={civil[key]}
                    />
                  </Box>
                  {deleteItemButton(() =>
                    clearCeremonyField('ceremoniaCivil', key, label)
                  )}
                </Flex>
              ) : null
            )}
            {civil.firmas && (
              <Flex align='center' gap='4px'>
                <Box style={{ flex: 1, minWidth: 0 }}>
                  <EditableData disabled={!canEditEvents}
                    type='text'
                    property='ceremoniaCivil.firmas'
                    title='Firmas'
                    value={civil.firmas}
                  />
                </Box>
                {deleteItemButton(() =>
                  clearCeremonyField('ceremoniaCivil', 'firmas', 'Firmas')
                )}
              </Flex>
            )}
            {civil.salida && (
              <Flex align='center' gap='4px'>
                <Box style={{ flex: 1, minWidth: 0 }}>
                  <EditableData disabled={!canEditEvents}
                    type='text'
                    property='ceremoniaCivil.salida'
                    title='Salida'
                    value={civil.salida}
                  />
                </Box>
                {deleteItemButton(() =>
                  clearCeremonyField('ceremoniaCivil', 'salida', 'Salida')
                )}
              </Flex>
            )}
            {civil.otros &&
              civil.otros.length > 0 && (
                <>
                  {civil.otros.map((item, index) => (
                    <Box
                      key={`civil-otro-${index}`}
                      style={{
                        position: 'relative',
                        borderLeft: '2px solid rgba(255, 255, 255, 0.1)',
                        paddingLeft: '12px',
                        paddingRight: '32px',
                        marginTop: '8px'
                      }}
                    >
                      {cornerDeleteButton(() =>
                        deleteCeremonyOtro(
                          'ceremoniaCivil',
                          index,
                          item.titulo || `Otro ${index + 1}`
                        )
                      )}
                      <EditableData disabled={!canEditEvents}
                        type='text'
                        property={`ceremoniaCivil.otros[${index}].titulo`}
                        title='Título'
                        value={item.titulo}
                      />
                      <EditableData disabled={!canEditEvents}
                        type='text'
                        property={`ceremoniaCivil.otros[${index}].cancion`}
                        title='Canción'
                        value={item.cancion}
                      />
                    </Box>
                  ))}
                </>
              )}
          </Box>
        )}

      {/* Ceremonia Extra */}
      {selectedEvent.ceremoniaExtra &&
        hasCeremonyContent(selectedEvent.ceremoniaExtra) && (
          <Box>
            {momentTitle('Ceremonia Extra')}
            {selectedEvent.ceremoniaExtra.ingreso && (
              <Flex align='center' gap='4px'>
                <Box style={{ flex: 1, minWidth: 0 }}>
                  <EditableData disabled={!canEditEvents}
                    type='text'
                    property='ceremoniaExtra.ingreso'
                    title='Ingreso'
                    value={selectedEvent.ceremoniaExtra.ingreso}
                  />
                </Box>
                {deleteItemButton(() =>
                  clearCeremonyField('ceremoniaExtra', 'ingreso', 'Ingreso')
                )}
              </Flex>
            )}
            {selectedEvent.ceremoniaExtra.firmas && (
              <Flex align='center' gap='4px'>
                <Box style={{ flex: 1, minWidth: 0 }}>
                  <EditableData disabled={!canEditEvents}
                    type='text'
                    property='ceremoniaExtra.firmas'
                    title='Firmas'
                    value={selectedEvent.ceremoniaExtra.firmas}
                  />
                </Box>
                {deleteItemButton(() =>
                  clearCeremonyField('ceremoniaExtra', 'firmas', 'Firmas')
                )}
              </Flex>
            )}
            {selectedEvent.ceremoniaExtra.salida && (
              <Flex align='center' gap='4px'>
                <Box style={{ flex: 1, minWidth: 0 }}>
                  <EditableData disabled={!canEditEvents}
                    type='text'
                    property='ceremoniaExtra.salida'
                    title='Salida'
                    value={selectedEvent.ceremoniaExtra.salida}
                  />
                </Box>
                {deleteItemButton(() =>
                  clearCeremonyField('ceremoniaExtra', 'salida', 'Salida')
                )}
              </Flex>
            )}
            {selectedEvent.ceremoniaExtra.otros &&
              selectedEvent.ceremoniaExtra.otros.length > 0 && (
                <>
                  {selectedEvent.ceremoniaExtra.otros.map((item, index) => (
                    <Box
                      key={`extra-otro-${index}`}
                      style={{
                        position: 'relative',
                        borderLeft: '2px solid rgba(255, 255, 255, 0.1)',
                        paddingLeft: '12px',
                        paddingRight: '32px',
                        marginTop: '8px'
                      }}
                    >
                      {cornerDeleteButton(() =>
                        deleteCeremonyOtro(
                          'ceremoniaExtra',
                          index,
                          item.titulo || `Otro ${index + 1}`
                        )
                      )}
                      <EditableData disabled={!canEditEvents}
                        type='text'
                        property={`ceremoniaExtra.otros[${index}].titulo`}
                        title='Título'
                        value={item.titulo}
                      />
                      <EditableData disabled={!canEditEvents}
                        type='text'
                        property={`ceremoniaExtra.otros[${index}].cancion`}
                        title='Canción'
                        value={item.cancion}
                      />
                    </Box>
                  ))}
                </>
              )}
          </Box>
        )}

      {/* Vals */}
      {selectedEvent.vals && selectedEvent.vals.length > 0 && (
        <Box>
          {momentTitle('Vals')}
          {selectedEvent.vals.map((song, index) => (
            <Flex key={`vals-${index}`} align='center' gap='4px'>
              <Box style={{ flex: 1, minWidth: 0 }}>
                <EditableData disabled={!canEditEvents}
                  type='text'
                  property={`vals[${index}]`}
                  title={`Vals ${index + 1}`}
                  value={song}
                />
              </Box>
              {deleteItemButton(() =>
                deleteMomentItem('vals', index, `Vals ${index + 1}`)
              )}
            </Flex>
          ))}
        </Box>
      )}

      {/* Apertura de pista */}
      {selectedEvent.openingPartySongs &&
        selectedEvent.openingPartySongs.length > 0 && (
          <Box>
            {momentTitle('Apertura de pista')}
            {selectedEvent.openingPartySongs.map((song, index) => (
              <Flex key={`opening-${index}`} align='center' gap='4px'>
                <Box style={{ flex: 1, minWidth: 0 }}>
                  <EditableData disabled={!canEditEvents}
                    type='text'
                    property={`openingPartySongs[${index}]`}
                    title={`Apertura de pista ${index + 1}`}
                    value={song}
                  />
                </Box>
                {deleteItemButton(() =>
                  deleteMomentItem(
                    'openingPartySongs',
                    index,
                    `Apertura de pista ${index + 1}`
                  )
                )}
              </Flex>
            ))}
          </Box>
        )}

      {/* Canciones de cierre */}
      {selectedEvent.closingSongs && selectedEvent.closingSongs.length > 0 && (
        <Box>
          {momentTitle('Canciones de cierre')}
          {selectedEvent.closingSongs.map((song, index) => (
            <Flex key={`closing-${index}`} align='center' gap='4px'>
              <Box style={{ flex: 1, minWidth: 0 }}>
                <EditableData disabled={!canEditEvents}
                  type='text'
                  property={`closingSongs[${index}]`}
                  title={`Tema ${index + 1}`}
                  value={song}
                />
              </Box>
              {deleteItemButton(() =>
                deleteMomentItem('closingSongs', index, `Tema ${index + 1}`)
              )}
            </Flex>
          ))}
        </Box>
      )}

      {/* Momentos personalizados */}
      {selectedEvent.customMoments &&
        selectedEvent.customMoments.length > 0 && (
          <Box>
            {momentTitle('Momentos')}
            {selectedEvent.customMoments.map((item: any, index: number) => (
              <Box
                key={`custom-${index}`}
                style={{
                  position: 'relative',
                  borderLeft: '2px solid rgba(255, 255, 255, 0.1)',
                  paddingLeft: '12px',
                  paddingRight: '32px',
                  marginBottom: '12px'
                }}
              >
                {cornerDeleteButton(() =>
                  deleteMomentItem(
                    'customMoments',
                    index,
                    item.titulo || `Momento ${index + 1}`
                  )
                )}
                <EditableData disabled={!canEditEvents}
                  type='text'
                  property={`customMoments[${index}].titulo`}
                  title='Título'
                  value={item.titulo}
                />
                <EditableData disabled={!canEditEvents}
                  type='text'
                  property={`customMoments[${index}].cancion`}
                  title='Canción'
                  value={item.cancion}
                />
              </Box>
            ))}
          </Box>
        )}

      {/* Música para ambientar */}
      {selectedEvent.ambienceMusic &&
        selectedEvent.ambienceMusic.length > 0 && (
          <Box>
            {momentTitle('Música para ambientar')}
            {selectedEvent.ambienceMusic.map((category, categoryIndex) => (
              <Box
                key={`ambience-${categoryIndex}`}
                style={{
                  position: 'relative',
                  borderLeft: '2px solid rgba(255, 255, 255, 0.1)',
                  paddingLeft: '12px',
                  paddingRight: '32px',
                  marginBottom: '12px'
                }}
              >
                {cornerDeleteButton(() =>
                  deleteMomentItem(
                    'ambienceMusic',
                    categoryIndex,
                    category.descripcion || `Momento ${categoryIndex + 1}`
                  )
                )}
                <EditableData disabled={!canEditEvents}
                  type='text'
                  property={`ambienceMusic[${categoryIndex}].descripcion`}
                  title='Momento/Descripción'
                  value={category.descripcion}
                />
                {category.generos && category.generos.length > 0 && (
                  <Box mt='xs' ml='md'>
                    <Text size='xs' c='dimmed' mb='4px'>
                      Géneros/Estilos:
                    </Text>
                    <Group gap='xs'>
                      {category.generos.map((genre, genreIndex) => (
                        <Badge
                          key={`genre-${genreIndex}`}
                          size='sm'
                          variant='light'
                        >
                          {genre}
                        </Badge>
                      ))}
                    </Group>
                  </Box>
                )}
              </Box>
            ))}
          </Box>
        )}

      <Divider my='md' />

      {/* Música de preferencia */}
      <Box>
        <Text fw={700} size='m' mb='xs' c='dimmed'>
          Música de preferencia
        </Text>
        <EditableData
          disabled
          type='chips'
          value={selectedEvent.music.forbidden}
          property='forbidden'
        />
        <EditableData
          disabled
          type='chips'
          value={selectedEvent.music.required}
          property='required'
        />
        <EditableData disabled={!canEditEvents}
          type='rate'
          property='genres'
          value={selectedEvent.music.genres}
        />
      </Box>

      <Divider my='md' />

      {/* Spotify Playlists */}
      <Box>
        <Text fw={700} size='m' mb='xs' c='dimmed'>
          Spotify Playlists
        </Text>
        <SpotifyTable />
      </Box>

      <Divider my='md' />

      {/* Archivos de música (subcarpeta 'musica' del evento). Se guarda solo esa lista. */}
      <FilesHandlerComponent
        field='musicFiles'
        subfolder='musica'
        title='Archivos de música'
        event={selectedEvent}
      />
    </Flex>
  );
};

const ShowInformation = ({
  selectedEvent,
  handleBandsChange,
  canEditEvents,
  role
}: {
  selectedEvent: EventModel | null;
  handleBandsChange: (bands: Band[]) => void;
  canEditEvents: boolean;
  role: any;
}) => {
  const [showEditableBand, setShowEditableBand] = useState<boolean>(false);
  const [selectedBand, setSelectedBand] = useState<Band | null>(null);
  const fetcher = (url: string) => fetch(url).then((res) => res.json());
  const { data: allBands, mutate: refetchBands } = useSWR<Band[]>(
    '/api/bands',
    fetcher
  );

  const handleEditBand = (band: Band) => {
    setSelectedBand(band);
    setShowEditableBand(true);
  };

  const handleSaveBand = async (band: Band) => {
    handleBandsChange(
      selectedBand
        ? selectedEvent!.bands.map((b) =>
            b.bandName === selectedBand.bandName ? band : b
          )
        : [...(selectedEvent?.bands || []), band]
    );
    await refetchBands();
    setShowEditableBand(false);
    setSelectedBand(null);
  };

  const handleCancelBand = () => {
    setSelectedBand(null);
    setShowEditableBand(false);
  };

  const handleDeleteBand = (indexToRemove: number) => {
    handleBandsChange(
      selectedEvent!.bands.filter((_, index) => index !== indexToRemove)
    );
  };

  const getFilePreview = (fileUrl: string) => {
    if (!fileUrl) return null;

    const isImage = /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(fileUrl);
    const isPdf = /\.pdf$/i.test(fileUrl);

    return (
      <Card
        withBorder
        padding='xs'
        style={{
          width: '80px',
          height: '80px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          transition: 'transform 0.2s, box-shadow 0.2s'
        }}
        onClick={() => window.open(fileUrl, '_blank')}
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
          <img
            src={fileUrl}
            alt='Show file'
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              borderRadius: '4px'
            }}
          />
        ) : isPdf ? (
          <svg width='40' height='40' viewBox='0 0 24 24' fill='#FF0000'>
            <path d='M14,2H6A2,2 0 0,0 4,4V20A2,2 0 0,0 6,22H18A2,2 0 0,0 20,20V8L14,2M15.5,16.5C15.5,17.61 14.61,18.5 13.5,18.5H11V20H9.5V13H13.5A2,2 0 0,1 15.5,15V16.5M13.5,16.5V15H11V16.5H13.5Z' />
          </svg>
        ) : (
          <svg width='40' height='40' viewBox='0 0 24 24' fill='#888888'>
            <path d='M14,2H6A2,2 0 0,0 4,4V20A2,2 0 0,0 6,22H18A2,2 0 0,0 20,20V8L14,2M18,20H6V4H13V9H18V20Z' />
          </svg>
        )}
      </Card>
    );
  };

  return (
    <Flex direction='column' gap='md' mt='8px'>
      {/* Título principal con botón de agregar */}
      <Flex justify='space-between' align='center' mb='md'>
        <Title order={3}>Shows Agregados</Title>
        {!showEditableBand && (
          <ProtectedAction requiredPermission='canEditShows'>
            <Button
              leftSection={<IconPlus size={16} />}
              onClick={() => {
                setSelectedBand(null);
                setShowEditableBand(true);
              }}
              color='green'
              size='sm'
            >
              Agregar Show
            </Button>
          </ProtectedAction>
        )}
      </Flex>

      {/* Formulario editable de band */}
      {showEditableBand && (
        <Card withBorder padding='lg' mb='md'>
          <EditableBand
            band={selectedBand || undefined}
            allBands={allBands || []}
            onSave={handleSaveBand}
            onCancel={handleCancelBand}
          />
        </Card>
      )}

      {/* Lista de Shows como Accordions */}
      {selectedEvent?.bands && selectedEvent.bands.length > 0 ? (
        <Accordion>
          {selectedEvent.bands.map((band, index) => (
            <Accordion.Item key={index} value={`band-${index}`}>
              <Accordion.Control>
                <Flex justify='space-between' align='center' pr='md'>
                  <Text size='lg' fw={700}>
                    Show: {band.bandName}
                  </Text>
                  <Group gap='xs' onClick={(e) => e.stopPropagation()}>
                    <ProtectedAction requiredPermission='canEditShows'>
                      <Button
                        size='xs'
                        variant='light'
                        color='blue'
                        onClick={() => handleEditBand(band)}
                      >
                        Editar
                      </Button>
                    </ProtectedAction>
                    <ProtectedAction requiredPermission='canDeleteShows'>
                      <Button
                        size='xs'
                        variant='light'
                        color='red'
                        onClick={() => handleDeleteBand(index)}
                      >
                        Eliminar
                      </Button>
                    </ProtectedAction>
                  </Group>
                </Flex>
              </Accordion.Control>
              <Accordion.Panel>
                <Flex direction='column' gap='md'>
                  {/* Sección de Contactos */}
                  {band.contacts && band.contacts.length > 0 && (
                    <>
                      <Text size='lg' fw={700} mb='xs'>
                        Contacto
                      </Text>
                      {band.contacts.map((contact, contactIndex) => (
                        <Box key={contactIndex} mb='xs'>
                          <Text size='sm' c='white'>
                            <Text component='span' fw={600}>
                              Contacto:
                            </Text>{' '}
                            {contact.name} -{' '}
                            <Text component='span' fw={600}>
                              Rol:
                            </Text>{' '}
                            {contact.rol} -{' '}
                            <Text component='span' fw={600}>
                              Tel:
                            </Text>{' '}
                            {obfuscatePhone(contact.phone, role, 'show')}
                          </Text>
                        </Box>
                      ))}
                    </>
                  )}

                  {/* Sección de Otros Datos */}
                  {(band.bandInfo ||
                    band.showTime ||
                    band.testTime ||
                    band.fileUrls) && (
                    <>
                      <Divider my='sm' />
                      <Text size='lg' fw={700} mb='xs'>
                        Otros datos
                      </Text>

                      {band.bandInfo && (
                        <EditableData disabled={!canEditEvents}
                          type='textarea'
                          property={`bands[${index}].bandInfo`}
                          title='Información adicional'
                          value={band.bandInfo}
                        />
                      )}

                      {band.showTime && (
                        <EditableData disabled={!canEditEvents}
                          type='text'
                          property={`bands[${index}].showTime`}
                          title='Hora de presentación'
                          value={band.showTime}
                        />
                      )}

                      {band.testTime && (
                        <EditableData disabled={!canEditEvents}
                          type='text'
                          property={`bands[${index}].testTime`}
                          title='Hora de prueba de sonido'
                          value={band.testTime}
                        />
                      )}

                      {(() => {
                        // Combinar fileUrl singular (legacy) con fileUrls array
                        const allFiles = [
                          ...((band as any).fileUrl
                            ? [(band as any).fileUrl]
                            : []),
                          ...(band.fileUrls || [])
                        ];
                        // Remover duplicados
                        const uniqueFiles = [...new Set(allFiles)];

                        return uniqueFiles.length > 0 ? (
                          <Box py='4px' mb='4px'>
                            <Text fw={600} size='sm' c='white' mb='xs'>
                              Archivos:
                            </Text>
                            <Flex gap='md' wrap='wrap'>
                              {uniqueFiles.map((fileUrl, idx) => (
                                <div key={idx}>{getFilePreview(fileUrl)}</div>
                              ))}
                            </Flex>
                          </Box>
                        ) : null;
                      })()}
                    </>
                  )}
                </Flex>
              </Accordion.Panel>
            </Accordion.Item>
          ))}
        </Accordion>
      ) : (
        !showEditableBand && (
          <Text c='dimmed' fs='italic'>
            No hay shows agregados
          </Text>
        )
      )}
    </Flex>
  );
};

const EquipmentInformation = () => {
  return <EquipmentTable />;
};
const TimingInformation = ({
  selectedEvent
}: {
  selectedEvent: EventModel | null;
}) => {
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingItem, setEditingItem] = useState<{
    time: string;
    title: string;
    details: string;
  } | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [newItem, setNewItem] = useState({ time: '', title: '', details: '' });
  const { setSelectedEvent, updateEventInList } = useDeganoCtx();
  const setLoadingCursor = useLoadingCursor();
  const notify = useNotification();
  const { isAdmin } = usePermissions();
  const saveEvent = useEventSave();

  // Regla 10: se manda SOLO `_id` + lo que cambia. Si un cambio de fechas
  // choca con otro evento, useEventSave abre la ventana para resolverlo.
  const updateEventData = async (updates: Partial<EventModel>) => {
    if (!selectedEvent) return;
    setLoadingCursor(true);
    notify({ loading: true });
    try {
      const result = await saveEvent({ _id: String(selectedEvent._id), ...updates });
      if (!result.ok) {
        if (result.cancelled) {
          if (result.error !== 'Cancelado') notify({ type: 'defaultError', message: result.error });
          return;
        }
        throw new Error(result.error || 'Error al actualizar');
      }
      const eventToUse = result.event || { ...selectedEvent, ...updates };
      // Las listas de archivos las maneja /api/eventFiles: se conservan las que se
      // muestran (esta respuesta puede ser anterior a una subida que terminó)
      setSelectedEvent((prev: any) => keepFileLists(eventToUse, prev));
      updateEventInList(eventToUse);
      notify();
    } catch (error) {
      notify({
        title: 'Operación errónea',
        message: (error as Error)?.message || 'Algo salió mal, vuelve a intentarlo',
        color: 'red'
      });
      console.error('Error updating event:', error);
    } finally {
      setLoadingCursor(false);
    }
  };

  const handleAddTiming = async () => {
    if (!selectedEvent) return;
    const updatedTiming = [...(selectedEvent.timing || []), newItem];
    await updateEventData({ timing: updatedTiming });
    setNewItem({ time: '', title: '', details: '' });
    setIsAdding(false);
  };

  const handleEditTiming = (index: number) => {
    if (!selectedEvent?.timing) return;
    setEditingIndex(index);
    setEditingItem({ ...selectedEvent.timing[index] });
  };

  const handleSaveEdit = async () => {
    if (!selectedEvent || editingIndex === null || !editingItem) return;
    const updatedTiming = selectedEvent.timing?.map((item, i) =>
      i === editingIndex ? editingItem : item
    );
    await updateEventData({ timing: updatedTiming });
    setEditingIndex(null);
    setEditingItem(null);
  };

  const handleCancelEdit = () => {
    setEditingIndex(null);
    setEditingItem(null);
  };

  const handleDeleteTiming = async (index: number) => {
    if (!selectedEvent) return;
    const updatedTiming = selectedEvent.timing?.filter((_, i) => i !== index);
    await updateEventData({ timing: updatedTiming });
  };

  // Reorden con update optimista: mostramos el nuevo orden al instante y,
  // si el guardado falla, revertimos al orden original. Así la tarjeta queda
  // donde se soltó (no vuelve a su lugar mientras se guarda).
  const handleReorderTiming = async (newTiming: EventModel['timing']) => {
    if (!selectedEvent) return;
    const previousEvent = selectedEvent;
    const optimisticEvent = { ...selectedEvent, timing: newTiming };
    setSelectedEvent(optimisticEvent);
    setLoadingCursor(true);
    notify({ loading: true });
    const timeStamp = new Date().toISOString();
    try {
      const response = await fetch(`/api/updateEvent?id=${timeStamp}`, {
        method: 'PUT',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        // Solo _id + lo que cambia (regla 10)
        body: JSON.stringify({ _id: selectedEvent._id, timing: newTiming })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Error al actualizar');
      const eventToUse = data.event || optimisticEvent;
      setSelectedEvent((prev: any) => keepFileLists(eventToUse, prev));
      updateEventInList(eventToUse);
      notify();
    } catch (error) {
      // Revertir al orden original (nuevo objeto para forzar re-render)
      setSelectedEvent((prev: any) => keepFileLists({ ...previousEvent }, prev));
      notify({ type: 'defaultError' });
      console.error('Error reordering timing:', error);
    } finally {
      setLoadingCursor(false);
    }
  };

  if (!selectedEvent) return null;

  return (
    <Flex direction='column' gap='md' mt='8px'>
      {/* Título con botón de agregar */}
      <Flex justify='space-between' align='center' mb='md'>
        <Title order={3}>Cronograma del Evento</Title>
        {!isAdding && (
          <ProtectedAction requiredPermission='canEditEvents'>
            <Button
              leftSection={<IconPlus size={16} />}
              variant='outline'
              onClick={() => setIsAdding(true)}
            >
              Agregar Evento al Cronograma
            </Button>
          </ProtectedAction>
        )}
      </Flex>

      {/* Formulario de agregar nuevo timing */}
      {isAdding && (
        <Card withBorder padding='md' mb='md'>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAddTiming();
            }}
          >
            <Text fw={500} mb='sm'>
              Nuevo Evento al Cronograma
            </Text>
            <Flex gap='sm' mb='sm' align='flex-end'>
              <TimePicker
                label='Hora'
                value={newItem.time}
                onChange={(value) => setNewItem({ ...newItem, time: value })}
                style={{ flex: 1 }}
              />
              <Box style={{ flex: 2 }}>
                <Text size='sm' fw={500} mb='4px'>
                  Título
                </Text>
                <Input
                  placeholder='Título del evento'
                  value={newItem.title}
                  onChange={(e) =>
                    setNewItem({ ...newItem, title: e.target.value })
                  }
                />
              </Box>
            </Flex>
            <Text size='sm' fw={500} mb='4px'>
              Detalles
            </Text>
            <Textarea
              placeholder='Detalles adicionales'
              value={newItem.details}
              onChange={(e) =>
                setNewItem({ ...newItem, details: e.target.value })
              }
              minRows={2}
              mb='sm'
            />
            <Group gap='xs'>
              <Button
                type='submit'
                onClick={handleAddTiming}
                color='green'
                size='xs'
              >
                Guardar
              </Button>
              <Button
                onClick={() => {
                  setIsAdding(false);
                  setNewItem({ time: '', title: '', details: '' });
                }}
                variant='light'
                color='gray'
                size='xs'
              >
                Cancelar
              </Button>
            </Group>
          </form>
        </Card>
      )}

      {/* Lista de timing */}
      {selectedEvent.timing && selectedEvent.timing.length > 0 ? (
        <Flex direction='column' gap='xs'>
          <SortableTimingList
            items={selectedEvent.timing}
            disabled={!isAdmin || editingIndex !== null || isAdding}
            onReorder={handleReorderTiming}
            renderItem={(item, index, dragHandleProps) => (
              <Card key={index} withBorder style={{ padding: '5px 10px' }}>
                {editingIndex === index ? (
                  // Modo edición
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSaveEdit();
                    }}
                  >
                    <Box>
                      <Text fw={500} mb='sm' c='dimmed'>
                        #{index + 1}
                      </Text>
                      <Flex gap='sm' mb='sm' align='flex-end'>
                        <TimePicker
                          label='Hora'
                          value={editingItem?.time || ''}
                          onChange={(value) =>
                            setEditingItem({ ...editingItem!, time: value })
                          }
                          style={{ flex: 1 }}
                        />
                        <Box style={{ flex: 2 }}>
                          <Text size='sm' fw={500} mb='4px'>
                            Título
                          </Text>
                          <Input
                            placeholder='Título del evento'
                            value={editingItem?.title || ''}
                            onChange={(e) =>
                              setEditingItem({
                                ...editingItem!,
                                title: e.target.value
                              })
                            }
                          />
                        </Box>
                      </Flex>
                      <Textarea
                        placeholder='Detalles adicionales'
                        value={editingItem?.details || ''}
                        onChange={(e) =>
                          setEditingItem({
                            ...editingItem!,
                            details: e.target.value
                          })
                        }
                        minRows={2}
                        mb='sm'
                      />
                      <Group gap='xs'>
                        <Button onClick={handleSaveEdit} color='green' size='xs'>
                          Guardar
                        </Button>
                        <Button
                          onClick={handleCancelEdit}
                          variant='light'
                          color='gray'
                          size='xs'
                        >
                          Cancelar
                        </Button>
                      </Group>
                    </Box>
                  </form>
                ) : (
                  // Modo visualización
                  <Flex justify='space-between' align='center' gap='md'>
                    <Flex gap='md' align='center' style={{ flex: 1 }}>
                      {isAdmin && editingIndex === null && !isAdding && (
                        <ActionIcon
                          variant='transparent'
                          title='Arrastrar para reordenar'
                          style={{
                            cursor: 'grab',
                            color: 'rgba(255,255,255,0.35)',
                            touchAction: 'none',
                            flexShrink: 0
                          }}
                          {...dragHandleProps}
                        >
                          <IconGripVertical size={16} />
                        </ActionIcon>
                      )}
                      <Text fw={600} c='dimmed' style={{ minWidth: '30px' }}>
                        #{index + 1}
                      </Text>
                      <Text fw={600} style={{ minWidth: '60px' }}>
                        {item.time}hs
                      </Text>
                      <Text fw={500} style={{ flex: 1 }}>
                        {item.title}
                      </Text>
                      {item.details && (
                        <Text size='sm' c='dimmed' style={{ flex: 2 }}>
                          {item.details}
                        </Text>
                      )}
                    </Flex>
                    <Group gap='xs'>
                      <ProtectedAction requiredPermission='canEditEvents'>
                        <Button
                          size='xs'
                          variant='light'
                          color='blue'
                          onClick={() => handleEditTiming(index)}
                        >
                          Editar
                        </Button>
                      </ProtectedAction>
                      <ProtectedAction requiredPermission='canEditEvents'>
                        <Button
                          size='xs'
                          variant='light'
                          color='red'
                          onClick={() => handleDeleteTiming(index)}
                        >
                          Eliminar
                        </Button>
                      </ProtectedAction>
                    </Group>
                  </Flex>
                )}
              </Card>
            )}
          />
        </Flex>
      ) : (
        !isAdding && (
          <Text c='dimmed' fs='italic'>
            No hay cronograma definido
          </Text>
        )
      )}
    </Flex>
  );
};
const MoreInfoInformation = ({
  selectedEvent,
  canEditEvents
}: {
  selectedEvent: EventModel | null;
  canEditEvents: boolean;
}) => {
  if (!selectedEvent) return null;
  return (
    <EditableData disabled={!canEditEvents}
      type='textarea'
      property='moreData'
      value={selectedEvent.moreData}
    />
  );
};

const EventPageContent = () => {
  const { setSelectedEvent, selectedEvent, loading, setFolderName, updateEventInList } =
    useDeganoCtx();
  const { user } = useUser();
  const { can, permissions, role, isAdmin } = usePermissions();
  const canEditEvents = can('canEditEvents');

  const { id } = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const setLoadingCursor = useLoadingCursor();
  const [dateString, setDateString] = useState('');
  const [showTabsVersion, setShowTabsVersion] = useState(true);
  const [activeTab, setActiveTab] = useState<string | null>('main');
  const [isMusicFieldsModalOpen, setIsMusicFieldsModalOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const notify = useNotification();

  // Obtener la ruta de origen si existe
  const fromPath = searchParams.get('from');

  // El "evento seleccionado" es global: mientras se carga ESTE evento todavía
  // puede ser el que se abrió antes. Hasta que no coincide con el id de la
  // página no se muestra nada editable (si no, cualquier edición — archivos,
  // pagos, playlist… — se guardaba en el OTRO evento).
  const eventForFiles = eventForPage(selectedEvent, id);
  // Alquiler: sin Show, Música, Timing ni Archivos (ver utils/eventKind)
  const rental = isRental(selectedEvent);
  const isThisEvent = !!eventForFiles;
  // Videos del evento (Drive): carpeta propia del evento; un evento viejo sin carpeta recibe una al subir
  const ensureVideoFolderId = async (): Promise<string> => {
    const eventId = eventForFiles?._id ? String(eventForFiles._id) : null;
    if (!eventId) throw new Error('No se pudo preparar la carpeta del evento');
    const res = await fetch('/api/eventFiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ _id: eventId, action: 'folder' })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.folderId) throw new Error(data?.error || 'No se pudo preparar la carpeta del evento');
    setSelectedEvent((prev: any) => (prev && String(prev._id) === eventId ? { ...prev, folderId: data.folderId } : prev));
    return data.folderId;
  };
  const videosBlock = eventForFiles ? (
    <EventVideos
      folderId={eventForFiles.folderId}
      ensureFolderId={ensureVideoFolderId}
      expiresAt={videoExpiresAt(eventForFiles)}
      initialVideos={eventForFiles.videos}
    />
  ) : null;

  // Fetch event directly from API instead of using cached allEvents
  useEffect(() => {
    const fetchEvent = async () => {
      try {
        const response = await fetch(`/api/getEvent?id=${id}`, {
          cache: 'no-store',
          headers: {
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache'
          }
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.event) {
          setLoadError(response.status === 404 ? 'No se encontró el evento.' : data?.error || 'No se pudo cargar el evento.');
          return;
        }
        setLoadError(null);
        if (data.event) {
          setSelectedEvent(data.event);
          setFolderName(
            `${new Date(data.event.date).toLocaleDateString('es-ES', {
              day: '2-digit',
              month: '2-digit',
              year: '2-digit'
            })} - ${data.event.type} - ${data.event.lugar}`
          );
        }
      } catch (error) {
        console.error('Error fetching event:', error);
        setLoadError('No se pudo cargar el evento.');
      }
    };

    if (id) {
      fetchEvent();
    }
  }, [id]);

  useEffect(() => {
    if (selectedEvent?.date) {
      const date = new Date(selectedEvent.date).toLocaleDateString('es-ES', {
        day: '2-digit',
        month: '2-digit',
        year: '2-digit'
      });
      setDateString(date);
    }
  }, [selectedEvent?.date]);

  useEffect(() => {
    setLoadingCursor(false);
  }, []);

  const handleBandsChange = async (bands: Band[]) => {
    setLoadingCursor(true);
    notify({ loading: true });
    try {
      const response = await fetch('/api/updateBands', {
        method: 'PUT',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json'
        },
        // Solo _id + lo que cambia (regla 10)
        body: JSON.stringify({ _id: selectedEvent?._id, bands })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.event) throw new Error(data.error || 'No se pudieron guardar las bandas');
      setSelectedEvent((prev: any) => keepFileLists(data.event, prev));
      updateEventInList(data.event);
      notify();
    } catch (err) {
      notify({ type: 'defaultError', message: err instanceof Error ? err.message : undefined });
      console.log(err);
    } finally {
      setLoadingCursor(false);
    }
  };

  const tabContent = {
    main: (
      <PDFActions
        sectionKey='main'
        showFullEventButton={true}
        isAdmin={isAdmin}
        eventTitle={
          dateString
            ? `${dateString} - ${selectedEvent?.type} - ${selectedEvent?.lugar}`
            : undefined
        }
      >
        <MainInformation selectedEvent={selectedEvent} canEditEvents={canEditEvents} role={role} />
      </PDFActions>
    ),
    bands: (
      <PDFActions
        sectionKey='bands'
        isAdmin={isAdmin}
        eventTitle={
          dateString
            ? `${dateString} - ${selectedEvent?.type} - ${selectedEvent?.lugar}`
            : undefined
        }
      >
        <ShowInformation
          selectedEvent={selectedEvent}
          handleBandsChange={handleBandsChange}
          canEditEvents={canEditEvents}
          role={role}
        />
      </PDFActions>
    ),
    music: (
      <PDFActions
        sectionKey='music'
        isAdmin={isAdmin}
        eventTitle={
          dateString
            ? `${dateString} - ${selectedEvent?.type} - ${selectedEvent?.lugar}`
            : undefined
        }
      >
        <MusicInformation
          selectedEvent={selectedEvent}
          onOpenMusicModal={() => setIsMusicFieldsModalOpen(true)}
          canEditEvents={canEditEvents}
        />
      </PDFActions>
    ),
    timing: (
      <PDFActions sectionKey='timing' isAdmin={isAdmin}>
        <TimingInformation selectedEvent={selectedEvent} />
      </PDFActions>
    ),
    moreInfo: (
      <PDFActions
        sectionKey='moreInfo'
        isAdmin={isAdmin}
        eventTitle={
          dateString
            ? `${dateString} - ${selectedEvent?.type} - ${selectedEvent?.lugar}`
            : undefined
        }
      >
        <MoreInfoInformation selectedEvent={selectedEvent} canEditEvents={canEditEvents} />
      </PDFActions>
    ),
    equipment: (
      <PDFActions
        sectionKey='equipment'
        isAdmin={isAdmin}
        eventTitle={
          dateString
            ? `${dateString} - ${selectedEvent?.type} - ${selectedEvent?.lugar}`
            : undefined
        }
        extraActions={
          selectedEvent ? <GenerateRemitoButton event={selectedEvent} /> : null
        }
      >
        <EquipmentInformation />
      </PDFActions>
    ),
    files: (
      <>
        <FilesHandlerComponent event={eventForFiles} />
        {!rental && videosBlock}
      </>
    ),
    payments: (
      <PDFActions
        sectionKey='payments'
        isAdmin={isAdmin}
        eventTitle={
          dateString
            ? `${dateString} - ${selectedEvent?.type} - ${selectedEvent?.lugar}`
            : undefined
        }
      >
        <EditablePayments />
      </PDFActions>
    )
  };

  const eventTabsContent = (
    <Tabs
      value={activeTab}
      onChange={(value: string | null) => setActiveTab(value)}
    >
      <Tabs.List>
        <Tabs.Tab value='main'>Información Principal</Tabs.Tab>
        {!rental && <Tabs.Tab value='bands'>Show</Tabs.Tab>}
        {!rental && <Tabs.Tab value='music'>Música</Tabs.Tab>}
        {!rental && <Tabs.Tab value='timing'>Timing</Tabs.Tab>}
        <Tabs.Tab value='moreInfo'>Más Información</Tabs.Tab>
        <Tabs.Tab value='equipment'>Equipos</Tabs.Tab>
        {!rental && <Tabs.Tab value='files'>Archivos</Tabs.Tab>}
        {isAdmin && <Tabs.Tab value='payments'>Presupuesto</Tabs.Tab>}
      </Tabs.List>
    </Tabs>
  );

  const tabsVersionContent = (
    <>
      {eventTabsContent}
      <div>{tabContent[(rental && RENTAL_HIDDEN_PAGE_TABS.includes(activeTab ?? '') ? 'main' : activeTab) as keyof typeof tabContent]}</div>
    </>
  );

  const allAccordionsContent = (!selectedEvent || !role) ? null : (
    <>
      <Flex direction='column' gap='8px'>
        <AccordionSet value='Información Principal'>
          <Grid gutter='xl'>
            <Grid.Col span={5.5}>
              <EditableData disabled={!(canEditEvents && getPermissions(role)?.canViewClientPhones)}
                type='text'
                property='phoneNumber'
                title='Teléfono'
                value={obfuscatePhone(selectedEvent.phoneNumber, role, 'client')}
              />
              <EditableData disabled={!canEditEvents}
                type='text'
                property='type'
                title='Tipo de evento'
                value={selectedEvent.type}
              />
              <EditableData disabled={!canEditEvents}
                type='date'
                property='date'
                title='Fecha'
                value={new Date(selectedEvent.date)}
              />
              {selectedEvent.endDate ? (
                <EditableData disabled={!canEditEvents}
                  type='date'
                  property='endDate'
                  title='Fecha Finalizacion'
                  value={new Date(selectedEvent.endDate)}
                />
              ) : (
                <></>
              )}
              <EditableData disabled={!canEditEvents}
                type='text'
                property='lugar'
                title='Lugar'
                value={selectedEvent.lugar}
              />
              <EditableData disabled={!canEditEvents}
                type='text'
                property='eventAddress'
                title='Dirección'
                value={selectedEvent.eventAddress}
              />
              <EditableData disabled={!canEditEvents}
                type='text'
                property='eventCity'
                title='Localidad'
                value={selectedEvent.eventCity}
              />
              <EditableData disabled={!canEditEvents}
                type='text'
                property='eventProvince'
                title='Provincia'
                value={selectedEvent.eventProvince || ''}
              />
              {selectedEvent.venueMapsUrl && (
                <>
                  <EditableData disabled={!canEditEvents}
                    type='text'
                    property='venueMapsUrl'
                    title='Ubicación (Google Maps)'
                    value={selectedEvent.venueMapsUrl}
                  />
                  <VenueMapsButton url={selectedEvent.venueMapsUrl} />
                </>
              )}
              <EditableData disabled={!canEditEvents}
                type='text'
                property='guests'
                title='Cantidad de invitados'
                value={selectedEvent.guests}
              />
            </Grid.Col>
            <Grid.Col
              span='auto'
              style={{ width: '2px', minWidth: '2px', flexGrow: 0 }}
            >
              <Divider orientation='vertical' />
            </Grid.Col>
            <Grid.Col span={5.5}>
              <EditableData disabled={!canEditEvents}
                type='text'
                property='age'
                title='Edad'
                value={selectedEvent.age}
              />
              {selectedEvent.email && (
                <EditableData disabled={!canEditEvents}
                  type='text'
                  property='email'
                  title='Email'
                  value={selectedEvent.email}
                />
              )}
              <EditableData disabled={!canEditEvents}
                type='text'
                property='guests'
                title='Invitados'
                value={selectedEvent.guests}
              />
            </Grid.Col>
          </Grid>
        </AccordionSet>
        {/* Alquiler: sin Show, Música ni Archivos (y Música lee selectedEvent.music, que un alquiler no tiene) */}
        {!rental && (
        <>
        <AccordionSet value='Show'>
          <BandList
            bands={selectedEvent?.bands || []}
            onBandsChange={handleBandsChange}
            editing={true}
          />
        </AccordionSet>
        <AccordionSet value='Música'>
          <AccordionSet value='Prohibidos'>
            <EditableData
              disabled
              type='chips'
              value={selectedEvent.music.forbidden}
              property='forbidden'
            />
          </AccordionSet>
          <AccordionSet value='Requeridos'>
            <EditableData
              disabled
              type='chips'
              value={selectedEvent.music.required}
              property='required'
            />
          </AccordionSet>
          <AccordionSet value='Géneros'>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '6px'
              }}
            >
              <EditableData disabled={!canEditEvents}
                type='rate'
                property='genres'
                value={selectedEvent.music.genres}
              />
            </div>
          </AccordionSet>
          <AccordionSet value='Playlist'>
            <SpotifyTable />
          </AccordionSet>
          <AccordionSet value='Archivos de música'>
            <FilesHandlerComponent field='musicFiles' subfolder='musica' title='Archivos de música' event={eventForFiles} />
          </AccordionSet>
        </AccordionSet>
        </>
        )}
        <AccordionSet value='Más Información'>
          <EditableData disabled={!canEditEvents}
            type='textarea'
            property='moreData'
            value={selectedEvent.moreData}
          />
        </AccordionSet>
        {/* <AccordionSet value='Equipos'>
          <EquipmentTable />
        </AccordionSet> */}
        {!rental && (
          <AccordionSet value='Archivos'>
            <>
              <FilesHandlerComponent event={eventForFiles} />
              {videosBlock}
            </>
          </AccordionSet>
        )}
        {isAdmin && (
          <AccordionSet value='Historial de pagos'>
            <EditablePayments />
          </AccordionSet>
        )}
      </Flex>
    </>
  );


  return selectedEvent && isThisEvent ? (
    <Container size='xl'>
      {loading ? (
        <Loader />
      ) : (
        <Box>
          {/* Botón de volver si viene desde el calendario */}
          {fromPath && fromPath.includes('/calendar') && (
            <Button
              variant='subtle'
              leftSection={<IconArrowLeft size={16} />}
              onClick={() => router.push(fromPath)}
              mb='md'
              size='sm'
            >
              Volver al calendario
            </Button>
          )}
          <Group gap='sm' mb='16px' align='center'>
            {rental && <RentalBadge size='lg' />}
            <Title>
              {`${dateString} - ${selectedEvent.type} -  ${selectedEvent.lugar}`}
            </Title>
          </Group>
          <EquipmentChangeNotice
            event={eventForFiles}
            onEventUpdated={(ev) => {
              setSelectedEvent((prev: any) => keepFileLists(ev, prev));
              updateEventInList(ev);
            }}
          />
          {showTabsVersion ? tabsVersionContent : allAccordionsContent}
        </Box>
      )}

      {/* Modal para editar campos de música */}
      {selectedEvent && (
        <MusicFieldsModal
          opened={isMusicFieldsModalOpen}
          onClose={() => setIsMusicFieldsModalOpen(false)}
          selectedEvent={selectedEvent}
          onSave={async (updates) => {
            setLoadingCursor(true);
            notify({ loading: true });
            try {
              const updatedEvent = { ...selectedEvent, ...updates };
              const response = await fetch(
                `/api/updateEvent?id=${Date.now()}`,
                {
                  method: 'PUT',
                  cache: 'no-store',
                  headers: {
                    'Content-Type': 'application/json'
                  },
                  // Solo _id + lo que cambia (regla 10)
                  body: JSON.stringify({ _id: selectedEvent._id, ...updates })
                }
              );
              const data = await response.json().catch(() => ({}));
              if (!response.ok) throw new Error(data.error || 'Error al guardar los datos de música');
              // updateEvent ya devuelve el evento completo: sin pedirlo de nuevo
              const saved = data.event || updatedEvent;
              setSelectedEvent((prev: any) => keepFileLists(saved, prev));
              updateEventInList(saved);

              notify({ message: 'Campos de música guardados exitosamente' });
            } catch (error) {
              console.error('Error saving music:', error);
              // El modal muestra el error y queda abierto (no se pierde lo cargado)
              throw error;
            } finally {
              setLoadingCursor(false);
            }
          }}
        />
      )}
    </Container>
  ) : (
    <Center h='60vh'>{loadError ? <Text>{loadError}</Text> : <Loader />}</Center>
  );
};

// La ventana de choques (al cambiar fechas) envuelve toda la página: la usan los
// guardados de fechas de MainInformation y de EditableData.
const EventPage = () => (
  <DateConflictProvider>
    <EventPageContent />
  </DateConflictProvider>
);

export default withPageAuthRequired(EventPage);
