import 'dayjs/locale/es';
import { EVENT_TABS } from '@/context/config';
import { useEffect, useState, useRef, useMemo } from 'react';
import { EventModel } from '@/context/types';
import { Anchor, Button, Input, TextInput, Divider, Text, Select, ComboboxItem, Grid, Flex } from '@mantine/core';
import { IconMapPin, IconTrash } from '@tabler/icons-react';
import useNotification from '@/hooks/useNotification';
import { isValidMapsUrl, normalizeMapsUrl, MAPS_URL_ERROR } from '@/utils/mapsUtils';
import { DatePickerInput, DateValue, TimePicker } from '@mantine/dates';
import { combineDateAndTime, toTimeString } from '@/utils/dateUtils';
import ArrivalLeadWarning from '@/components/ArrivalLeadWarning/ArrivalLeadWarning';
import { nextArrival, pickerDay } from '@/utils/arrivalSuggestion';
import { usePermissions } from '@/hooks/usePermissions';
import CategorySelect from '@/components/EventCategories/CategorySelect';
import EventCategoriesModal from '@/components/EventCategories/EventCategoriesModal';
import { useEventCategories } from '@/hooks/useEventCategories';
import { EventCategory, categoryKey } from '@/utils/eventCategories';
import { venueExists, venueMatchKey, venueNotLoadedError } from '@/utils/venues';

// 'YYYY-MM-DD' → Date (medianoche local) para los estados del formulario
const dayToLocalDate = (day: string): Date => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
};

const EventForm = ({
  event,
  onNextTab,
  onBackTab,
  validate,
  setValidate,
  updateEvent,
  onFormDataChange,
  isRental = false
}: {
  event: EventModel;
  onNextTab: Function;
  onBackTab: Function;
  validate: boolean;
  setValidate: Function;
  updateEvent?: Function;
  onFormDataChange?: (data: EventModel) => void;
  isRental?: boolean; // alquiler: sin horarios de ceremonia (iglesia / civil)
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

  const initialEvent: EventModel = {
    ...event,
    churchDate: typeof event.churchDate === 'string' ? event.churchDate : '',
    civil: typeof event.civil === 'string' ? event.civil : ''
  };
  const [eventData, setEventData] = useState<EventModel>(initialEvent);
  const [dateOnly, setDateOnly] = useState<DateValue>(
    event.date ? new Date(event.date) : null
  );
  const [timeOnly, setTimeOnly] = useState<string>(
    event.date ? toTimeString(new Date(event.date)) : ''
  );
  const [endDateOnly, setEndDateOnly] = useState<DateValue>(
    event.endDate ? new Date(event.endDate) : null
  );
  const [endTimeOnly, setEndTimeOnly] = useState<string>(
    event.endDate ? toTimeString(new Date(event.endDate)) : ''
  );
  const [staffArrivalDateOnly, setStaffArrivalDateOnly] = useState<DateValue>(
    parseISODate(event.staffArrivalDate)
  );
  const [equipmentArrivalDateOnly, setEquipmentArrivalDateOnly] = useState<DateValue>(
    parseISODate(event.equipmentArrivalDate)
  );
  const [salons, setSalons] = useState<string[]>([]);
  const [salonObjects, setSalonObjects] = useState<any[]>([]); // Objetos completos de salones
  const [originalSalons, setOriginalSalons] = useState<string[]>([]); // Lista original de la BD
  const [loadingSalons, setLoadingSalons] = useState(true);
  const [salonsLoaded, setSalonsLoaded] = useState(false);
  const [searchValue, setSearchValue] = useState('');
  // Lugares nuevos: solo admin (crea la ficha en Lugares). El resto elige de la lista.
  const { can, isAdmin } = usePermissions();
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const canCreateSalons = can('canCreateSalons');
  // Lugar escrito que no está en la lista (quien no puede crearlo): se avisa y no se agrega
  const [unknownVenue, setUnknownVenue] = useState('');
  const [removingMapsUrl, setRemovingMapsUrl] = useState(false);
  const notify = useNotification();
  const skipSyncRef = useRef(false); // Para evitar sincronización cuando actualizamos nosotros

  // Fetch salons from API
  useEffect(() => {
    const fetchSalons = async () => {
      setLoadingSalons(true);
      try {
        const response = await fetch('/api/salons');
        const data = await response.json();
        if (data.salons) {
          setSalonObjects(data.salons); // Guardar objetos completos
          const salonNames = data.salons
            .map((s: any) => s.name)
            .sort((a: string, b: string) => a.localeCompare(b));
          setSalons(salonNames);
          setOriginalSalons(salonNames); // Guardar lista original
          setSalonsLoaded(true);
        }
      } catch (error) {
        console.error('Error fetching salons:', error);
      } finally {
        setLoadingSalons(false);
      }
    };
    fetchSalons();
  }, []);

  // Sincronizar estado local con el prop event cuando el usuario navega
  useEffect(() => {
    // Si acabamos de actualizar nosotros mismos, no sincronizar
    if (skipSyncRef.current) {
      skipSyncRef.current = false;
      return;
    }

    if (event) {
      const updatedEvent: EventModel = {
        ...event,
        churchDate: typeof event.churchDate === 'string' ? event.churchDate : '',
        civil: typeof event.civil === 'string' ? event.civil : ''
      };
      setEventData(updatedEvent);

      // Actualizar fechas y horas
      if (event.date) {
        setDateOnly(new Date(event.date));
        setTimeOnly(toTimeString(new Date(event.date)));
      }
      if (event.endDate) {
        setEndDateOnly(new Date(event.endDate));
        setEndTimeOnly(toTimeString(new Date(event.endDate)));
      }

      // Actualizar fechas de llegada usando parseISODate
      const staffDate = parseISODate(event.staffArrivalDate);
      if (staffDate) {
        setStaffArrivalDateOnly(staffDate);
      }
      const equipmentDate = parseISODate(event.equipmentArrivalDate);
      if (equipmentDate) {
        setEquipmentArrivalDateOnly(equipmentDate);
      }
    }
  }, [event]);

  // Inicio anterior (para saber si la llegada sigue con el valor sugerido)
  const prevStartRef = useRef<Date | null>(null);

  useEffect(() => {
    // Guardar fecha aunque no haya hora (usar 00:00 como default)
    const time = timeOnly || '00:00';
    const combined = combineDateAndTime(dateOnly, time);
    if (combined) {
      const updatedData: EventModel = { ...eventData, date: combined };

      // Sugerencia de llegada (staff y equipamiento): el día del evento, 2 h antes
      // del inicio. Solo con hora de inicio cargada. Se completa si está vacía y se
      // actualiza si sigue con el valor sugerido; si la cambiaron a mano, no se toca.
      if (timeOnly) {
        const prevStart = prevStartRef.current;
        const staffNext = nextArrival(
          { day: pickerDay(staffArrivalDateOnly), time: eventData.staffArrivalTime },
          prevStart,
          combined
        );
        if (staffNext) {
          const d = dayToLocalDate(staffNext.day);
          updatedData.staffArrivalDate = d;
          updatedData.staffArrivalTime = staffNext.time;
          setStaffArrivalDateOnly(d);
        }
        const equipmentNext = nextArrival(
          { day: pickerDay(equipmentArrivalDateOnly), time: eventData.equipmentArrivalTime },
          prevStart,
          combined
        );
        if (equipmentNext) {
          const d = dayToLocalDate(equipmentNext.day);
          updatedData.equipmentArrivalDate = d;
          updatedData.equipmentArrivalTime = equipmentNext.time;
          setEquipmentArrivalDateOnly(d);
        }
        prevStartRef.current = combined;
      }
      setEventData(updatedData);

      // Guardar para que persista al cambiar de tab
      if (updateEvent) {
        skipSyncRef.current = true;
        updateEvent(updatedData);
      }
    }
  }, [dateOnly, timeOnly]);

  useEffect(() => {
    // Guardar fecha aunque no haya hora (usar 00:00 como default)
    const time = endTimeOnly || '00:00';
    const combined = combineDateAndTime(endDateOnly, time);
    if (combined) {
      const updatedData = { ...eventData, endDate: combined };
      setEventData(updatedData);

      // Guardar para que persista al cambiar de tab
      if (updateEvent) {
        skipSyncRef.current = true;
        updateEvent(updatedData);
      }
    }
  }, [endDateOnly, endTimeOnly]);

  // Sincronizar staffArrivalDateOnly con eventData
  useEffect(() => {
    if (staffArrivalDateOnly !== null) {
      const updatedData = { ...eventData, staffArrivalDate: staffArrivalDateOnly };
      setEventData(updatedData);

      // Guardar para que persista al cambiar de tab
      if (updateEvent) {
        skipSyncRef.current = true;
        updateEvent(updatedData);
      }
    }
  }, [staffArrivalDateOnly]);

  // Sincronizar equipmentArrivalDateOnly con eventData
  useEffect(() => {
    if (equipmentArrivalDateOnly !== null) {
      const updatedData = { ...eventData, equipmentArrivalDate: equipmentArrivalDateOnly };
      setEventData(updatedData);

      // Guardar para que persista al cambiar de tab
      if (updateEvent) {
        skipSyncRef.current = true;
        updateEvent(updatedData);
      }
    }
  }, [equipmentArrivalDateOnly]);

  // Notificar al padre cuando cambian los datos (para persistir al cambiar de tab)
  useEffect(() => {
    if (onFormDataChange) {
      onFormDataChange(eventData);
    }
  }, [eventData, onFormDataChange]);

  const requiredFields: (keyof EventModel)[] = [
    'date',
    'endDate',
    'categoryId',
    'eventCity',
    'lugar'
  ];
  const handleInputChange = (e: any) => {
    const updatedData = {
      ...eventData,
      [e.target.name]: e.target.value
    };
    setEventData(updatedData);

    // Guardar inmediatamente para que persista al cambiar de tab
    if (updateEvent && ['eventCity', 'eventProvince', 'eventAddress', 'venueContact', 'venueContactName', 'venueContactPhone', 'venueMapsUrl', 'type', 'company', 'guests'].includes(e.target.name)) {
      skipSyncRef.current = true;
      updateEvent(updatedData);
    }
  };

  // Valida en tiempo real si la fecha/hora de fin es anterior a la de inicio
  const endBeforeStart = useMemo(() => {
    const start = combineDateAndTime(dateOnly, timeOnly);
    const end = combineDateAndTime(endDateOnly, endTimeOnly);
    if (!start || !end) return false;
    return end <= start;
  }, [dateOnly, timeOnly, endDateOnly, endTimeOnly]);

  const validateTimes = () => {
    const timeValid = timeOnly && timeOnly.trim() !== '';
    const endTimeValid = endTimeOnly && endTimeOnly.trim() !== '';
    return timeValid && endTimeValid && !endBeforeStart;
  };

  const validateRequiredFields = () => {
    setValidate(true);
    const isValid: boolean = requiredFields.every((field: keyof EventModel) => {
      const value = eventData[field as keyof EventModel];
      if (field === 'date' || field === 'endDate') {
        return value instanceof Date && !isNaN(value.getTime());
      }
      return value && String(value).trim() !== '';
    });
    return isValid;
  };
  const saveSalonIfNew = async () => {
    if (!eventData.lugar) return;

    // Buscar si el salón existe en la BD
    const existingSalon = salonObjects.find(s => s.name === eventData.lugar);

    // El link de Maps es opcional: si el evento no trae link, el salón conserva el suyo
    // (nunca se borra desde acá). Solo se manda cuando hay uno cargado.
    const mapsUrl = normalizeMapsUrl(eventData.venueMapsUrl) || '';
    const mapsUrlField = mapsUrl ? { mapsUrl } : {};

    const salonFields = {
      name: eventData.lugar,
      city: eventData.eventCity || '',
      province: eventData.eventProvince || '',
      address: eventData.eventAddress || '',
      contactName: eventData.venueContactName || '',
      contactPhone: eventData.venueContactPhone || eventData.venueContact || '',
      ...mapsUrlField
    };

    try {
      if (existingSalon) {
        // Si existe, hacer PUT para actualizar (solo si hay cambios)
        const hasChanges =
          existingSalon.city !== eventData.eventCity ||
          existingSalon.province !== eventData.eventProvince ||
          existingSalon.address !== eventData.eventAddress ||
          existingSalon.contactName !== eventData.venueContactName ||
          existingSalon.contactPhone !== eventData.venueContactPhone ||
          (!!mapsUrl && (existingSalon.mapsUrl || '') !== mapsUrl);

        if (hasChanges) {
          const response = await fetch('/api/salons', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ _id: existingSalon._id, ...salonFields })
          });

          if (!response.ok) {
            const errorData = await response.json();
            console.error('Error updating salon:', errorData);
          } else {
            console.log('Salón actualizado exitosamente:', eventData.lugar);
            // Actualizar la copia local para que al volver a elegirlo se precargue lo nuevo
            setSalonObjects((prev) =>
              prev.map((s) => (s._id === existingSalon._id ? { ...s, ...salonFields } : s))
            );
          }
        }
      } else if (!originalSalons.includes(eventData.lugar)) {
        // Si no existe, hacer POST para crear
        const response = await fetch('/api/salons', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(salonFields)
        });

        if (!response.ok) {
          const errorData = await response.json();
          console.error('Error saving salon:', errorData);
        } else {
          console.log('Salón guardado exitosamente:', eventData.lugar);
          // Agregar a la lista original para que no se intente guardar de nuevo
          setOriginalSalons((prev) => [...prev, eventData.lugar]);
          // Sumarlo a la copia local para que al volver a elegirlo se precarguen sus datos
          const data = await response.json();
          if (data?.salon) setSalonObjects((prev) => [...prev, data.salon]);
        }
      }
    } catch (error) {
      console.error('Error saving salon:', error);
    }
  };

  // Único camino para quitarle el link de Maps a un salón: el botón "Eliminar".
  // Borrar el texto del input a mano NO toca el salón (conserva su link).
  const removeMapsUrl = async () => {
    const clearedData = { ...eventData, venueMapsUrl: '' };
    const applyToEvent = () => {
      setEventData(clearedData);
      if (updateEvent) {
        skipSyncRef.current = true;
        updateEvent(clearedData);
      }
    };

    const salon = salonObjects.find(s => s.name === eventData.lugar);
    // Salón nuevo o sin link guardado: solo se limpia el campo del evento
    if (!salon?.mapsUrl) {
      applyToEvent();
      return;
    }

    setRemovingMapsUrl(true);
    try {
      // PATCH: el server cambia SOLO mapsUrl, ningún otro dato del salón
      const response = await fetch('/api/salons', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ _id: salon._id, mapsUrl: '' })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        notify({
          title: 'Operación errónea',
          message: data.error || 'No se pudo eliminar el link del lugar',
          color: 'red'
        });
        return;
      }
      setSalonObjects((prev) =>
        prev.map((s) => (s._id === salon._id ? { ...s, mapsUrl: '' } : s))
      );
      applyToEvent();
      notify({ message: `Se eliminó el link de Google Maps de "${salon.name}"` });
    } catch (error) {
      console.error('Error removing salon maps url:', error);
      notify({ type: 'defaultError' });
    } finally {
      setRemovingMapsUrl(false);
    }
  };

  const selectedSalonHasMapsUrl = !!salonObjects.find(
    s => s.name === eventData.lugar
  )?.mapsUrl;

  // Elegir un lugar de la lista: copia sus datos al evento
  const handleVenueSelect = (value: string | null) => {
    setUnknownVenue('');
    // Buscar si el salón seleccionado existe en la BD
    const selectedSalon = salonObjects.find(s => s.name === value);

    let updatedData = { ...eventData, lugar: value || '' };

    // Si es un salón existente, autocompletar los campos con los datos del salón
    // Si el salón no tiene esos datos, blanquearlos
    if (selectedSalon) {
      updatedData = {
        ...updatedData,
        eventCity: selectedSalon.city || '',
        eventProvince: selectedSalon.province || '',
        eventAddress: selectedSalon.address || '',
        // Siempre usar los datos del salón (aunque sean vacíos)
        venueContactName: selectedSalon.contactName || '',
        venueContactPhone: selectedSalon.contactPhone || '',
        venueMapsUrl: selectedSalon.mapsUrl || ''
      };
    } else {
      // Si no es un salón existente (nuevo), limpiar los campos
      updatedData = {
        ...updatedData,
        eventCity: '',
        eventProvince: '',
        eventAddress: '',
        venueContactName: '',
        venueContactPhone: '',
        venueMapsUrl: ''
      };
    }

    setEventData(updatedData);
    setSearchValue('');
    // Guardar en el padre inmediatamente
    if (updateEvent) {
      skipSyncRef.current = true;
      updateEvent(updatedData);
    }
  };

  // Categoría (tipo de evento) elegida de la lista: el `type` es su nombre
  // Con el estado más reciente (no el del render): la auto-elección puede correr en
  // el mismo commit que los efectos de fecha/llegada y no tiene que pisarlos
  const handleCategoryChange = (cat: EventCategory | null) => {
    setEventData((prev) => ({ ...prev, categoryId: cat?._id, type: cat?.name ?? '' }));
  };
  // Persistir en el padre (para cambiar de pestaña) con el estado ya aplicado
  const lastCategoryRef = useRef(eventData.categoryId);
  useEffect(() => {
    if (eventData.categoryId === lastCategoryRef.current) return;
    lastCategoryRef.current = eventData.categoryId;
    if (updateEvent) {
      skipSyncRef.current = true;
      updateEvent(eventData);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventData.categoryId]);

  // Sin categoría todavía: se elige sola la que corresponde al tipo que ya trae el
  // formulario ("Alquiler" precargado en un alquiler, o un borrador viejo con texto)
  const { data: categories } = useEventCategories();
  useEffect(() => {
    if (!categories || eventData.categoryId) return;
    const wanted = eventData.eventKind === 'alquiler' && !eventData.type?.trim() ? 'alquiler' : categoryKey(eventData.type);
    const match = wanted && categories.find((c) => !c.archived && categoryKey(c.name) === wanted);
    if (match) handleCategoryChange(match);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, eventData.categoryId, eventData.type, eventData.eventKind]);

  // Lo escrito coincide con un lugar cargado (sin mayúsculas/espacios de más): se elige ese
  const existingVenueName = (typed: string) =>
    salonObjects.find((s) => venueMatchKey(s.name) === venueMatchKey(typed))?.name as string | undefined;

  // Aviso de lugar sin ficha para quien no puede crearlo (también un lugar que
  // venía de un borrador). Mientras cargan los lugares no se avisa.
  const venueWarning = !canCreateSalons && salonsLoaded
    ? unknownVenue && !venueExists(unknownVenue, salonObjects)
      ? venueNotLoadedError(unknownVenue)
      : eventData.lugar && !venueExists(eventData.lugar, salonObjects)
        ? venueNotLoadedError(eventData.lugar)
        : null
    : null;

  const next = async () => {
    // Sin la lista (cargando o falló) no se bloquea acá: el servidor igual lo controla
    if (!canCreateSalons && salonsLoaded && eventData.lugar && !venueExists(eventData.lugar, salonObjects)) {
      setUnknownVenue(eventData.lugar);
      return;
    }
    const baseValid = validateRequiredFields();
    const timesValid = validateTimes();
    const mapsUrlValid = isValidMapsUrl(eventData.venueMapsUrl);

    if (baseValid && timesValid && mapsUrlValid) {
      setValidate(false);
      await saveSalonIfNew();
      if (updateEvent) {
        updateEvent(eventData);
      }
      onNextTab(EVENT_TABS.SHOW, eventData);
    }
  };
  const back = () => {
    if (updateEvent) {
      updateEvent(eventData);
    }
    onBackTab(EVENT_TABS.CLIENT, eventData);
  };

  return (
    <>
      {/* SECCIÓN: DATOS DEL EVENTO */}
      <Text size='lg' fw={700} mb='md'>Datos del evento</Text>
      <Grid gutter="md">
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <DatePickerInput
            placeholder='Fecha de evento *'
            name='dateOnly'
            locale='es'
            valueFormat='DD/MM/YYYY'
            value={dateOnly}
            onChange={setDateOnly}
            error={validate && !dateOnly}
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <DatePickerInput
            placeholder='Fecha finalización del evento *'
            name='endDateOnly'
            locale='es'
            valueFormat='DD/MM/YYYY'
            value={endDateOnly}
            onChange={setEndDateOnly}
            defaultDate={dateOnly ? new Date(dateOnly) : undefined}
            key={dateOnly ? dateOnly.toString() : 'no-date'}
            error={validate && !endDateOnly}
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <CategorySelect
            placeholder='Tipo de evento *'
            value={eventData.categoryId}
            onChange={handleCategoryChange}
            error={validate && !eventData.categoryId}
          />
          {isAdmin && (
            <Anchor component='button' type='button' size='xs' mt={4} onClick={() => setCategoriesOpen(true)}>
              Administrar tipos de evento
            </Anchor>
          )}
          {isAdmin && <EventCategoriesModal opened={categoriesOpen} onClose={() => setCategoriesOpen(false)} />}
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <Input
            type='text'
            placeholder='Empresa'
            name='company'
            onChange={handleInputChange}
            autoComplete='off'
            value={eventData.company || ''}
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <Input
            placeholder='Cantidad de Invitados'
            type='text'
            name='guests'
            onChange={handleInputChange}
            autoComplete='off'
            value={eventData.guests}
          />
        </Grid.Col>
      </Grid>

      <Divider my='xl' />

      {/* SECCIÓN: UBICACIÓN */}
      <Text size='lg' fw={700} mb='md'>Ubicación</Text>
      <Grid gutter="md">
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <Select
            placeholder='Lugar *'
            name='lugar'
            data={salons}
            value={eventData.lugar}
            onChange={handleVenueSelect}
            searchable
            searchValue={searchValue}
            onSearchChange={setSearchValue}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchValue.trim() && !salons.includes(searchValue.trim())) {
                const known = existingVenueName(searchValue);
                if (known) {
                  handleVenueSelect(known);
                  return;
                }
                if (!canCreateSalons) {
                  setUnknownVenue(searchValue.trim());
                  return;
                }
                // Agregar el nuevo salón a la lista local
                setSalons((current) => [...current, searchValue.trim()]);
                const updatedData = { ...eventData, lugar: searchValue.trim() };
                setEventData(updatedData);
                setSearchValue('');
                // Guardar en el padre inmediatamente
                if (updateEvent) {
                  skipSyncRef.current = true;
                  updateEvent(updatedData);
                }
              }
            }}
            onBlur={() => {
              // Si hay un valor escrito que no está en la lista, agregarlo
              if (searchValue.trim() && !salons.includes(searchValue.trim())) {
                const known = existingVenueName(searchValue);
                if (known) {
                  handleVenueSelect(known);
                  return;
                }
                if (!canCreateSalons) {
                  setUnknownVenue(searchValue.trim());
                  return;
                }
                setSalons((current) => [...current, searchValue.trim()]);
                const updatedData = { ...eventData, lugar: searchValue.trim() };
                setEventData(updatedData);
                setSearchValue('');
                // Guardar en el padre inmediatamente
                if (updateEvent) {
                  skipSyncRef.current = true;
                  updateEvent(updatedData);
                }
              }
            }}
            error={venueWarning || (validate && !eventData.lugar)}
            disabled={loadingSalons}
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <Input
            type='text'
            placeholder='Localidad *'
            name='eventCity'
            value={eventData.eventCity}
            onChange={handleInputChange}
            autoComplete='off'
            error={validate && !eventData.eventCity}
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <Input
            type='text'
            placeholder='Dirección'
            name='eventAddress'
            value={eventData.eventAddress}
            onChange={handleInputChange}
            autoComplete='off'
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <Input
            type='text'
            placeholder='Provincia'
            name='eventProvince'
            value={eventData.eventProvince || ''}
            onChange={handleInputChange}
            autoComplete='off'
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <Input
            type='text'
            placeholder='Nombre contacto del lugar'
            name='venueContactName'
            value={eventData.venueContactName || ''}
            onChange={handleInputChange}
            autoComplete='off'
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <Input
            type='text'
            placeholder='Teléfono de contacto'
            name='venueContactPhone'
            value={eventData.venueContactPhone || ''}
            onChange={handleInputChange}
            autoComplete='off'
          />
        </Grid.Col>
        <Grid.Col span={12}>
          <Flex gap='sm' align='flex-start'>
            <TextInput
              style={{ flex: 1 }}
              placeholder='Ubicación - link de Google Maps (opcional)'
              name='venueMapsUrl'
              value={eventData.venueMapsUrl || ''}
              onChange={handleInputChange}
              autoComplete='off'
              leftSection={<IconMapPin size={16} />}
              disabled={removingMapsUrl}
              error={!isValidMapsUrl(eventData.venueMapsUrl) ? MAPS_URL_ERROR : undefined}
            />
            {(eventData.venueMapsUrl || selectedSalonHasMapsUrl) && (
              <Button
                variant='light'
                color='red'
                leftSection={<IconTrash size={16} />}
                onClick={removeMapsUrl}
                loading={removingMapsUrl}
              >
                Eliminar
              </Button>
            )}
          </Flex>
        </Grid.Col>
      </Grid>

      <Divider my='xl' />

      {/* SECCIÓN: HORARIOS */}
      <Text size='lg' fw={700} mb='md'>Horarios</Text>
      <Grid gutter="md">
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <TimePicker
            label='Hora de inicio *'
            name='timeOnly'
            value={timeOnly}
            onChange={(value: string) => setTimeOnly(value)}
            error={validate && !timeOnly}
          />
        </Grid.Col>

        <Grid.Col span={{ base: 12, sm: 6 }}>
          <TimePicker
            label='Hora de Finalización *'
            name='endTimeOnly'
            value={endTimeOnly}
            onChange={(value: string) => setEndTimeOnly(value)}
            error={
              validate && !endTimeOnly
                ? true
                : endBeforeStart
                ? 'La fecha y hora de finalización es anterior a la de inicio'
                : undefined
            }
          />
        </Grid.Col>

        {!isRental && (
        <>
        <Grid.Col span={{ base: 12, sm: 6 }}>
          <TimePicker
            label='Hora de iglesia'
            name='churchDate'
            value={eventData.churchDate || ''}
            onChange={(value: string) =>
              setEventData((prev) => ({ ...prev, churchDate: value }))
            }
          />
        </Grid.Col>

        <Grid.Col span={{ base: 12, sm: 6 }}>
          <TimePicker
            label='Hora del civil'
            name='civil'
            value={eventData.civil || ''}
            onChange={(value: string) =>
              setEventData((prev) => ({ ...prev, civil: value }))
            }
          />
        </Grid.Col>
        </>
        )}

        <Grid.Col span={{ base: 12, sm: 6 }}>
          <DatePickerInput
            label='Fecha llegada staff'
            placeholder='Fecha llegada staff'
            name='staffArrivalDate'
            locale='es'
            valueFormat='DD/MM/YYYY'
            value={staffArrivalDateOnly}
            onChange={setStaffArrivalDateOnly}
          />
        </Grid.Col>

        <Grid.Col span={{ base: 12, sm: 6 }}>
          <DatePickerInput
            label='Fecha llegada equipamiento'
            placeholder='Fecha llegada equipamiento'
            name='equipmentArrivalDate'
            locale='es'
            valueFormat='DD/MM/YYYY'
            value={equipmentArrivalDateOnly}
            onChange={setEquipmentArrivalDateOnly}
          />
        </Grid.Col>

        <Grid.Col span={{ base: 12, sm: 6 }}>
          <TimePicker
            label='Horario llegada staff'
            description='Sugerido: el día del evento, 2 h antes del inicio (podés cambiarlo)'
            name='staffArrivalTime'
            value={eventData.staffArrivalTime || ''}
            onChange={(value: string) =>
              setEventData((prev) => ({ ...prev, staffArrivalTime: value }))
            }
          />
        </Grid.Col>

        <Grid.Col span={{ base: 12, sm: 6 }}>
          <TimePicker
            label='Horario llegada equipamiento'
            description='Sugerido: el día del evento, 2 h antes del inicio (podés cambiarlo)'
            name='equipmentArrivalTime'
            value={eventData.equipmentArrivalTime || ''}
            onChange={(value: string) =>
              setEventData((prev) => ({ ...prev, equipmentArrivalTime: value }))
            }
          />
        </Grid.Col>
      </Grid>

      {/* Llegada del equipamiento más de 3 días antes: confirmar (si no, la
          reserva arranca con el evento). Ver utils/reservationRange */}
      <ArrivalLeadWarning
        event={eventData}
        onConfirm={(key) => setEventData((prev) => ({ ...prev, equipmentArrivalConfirmedFor: key }))}
      />

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          marginTop: '20px'
        }}
      >
        <Button onClick={back}>Atrás</Button>
        <Button onClick={next}>Siguiente</Button>
      </div>
    </>
  );
};
export default EventForm;
