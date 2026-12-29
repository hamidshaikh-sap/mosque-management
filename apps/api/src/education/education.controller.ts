import { Controller } from '@nestjs/common';
import { routes } from '@mosque/contracts';
import type { Credential } from '@mosque/db';
import { Endpoint, Input, type InputOf } from '../http/endpoint.js';
import { Cred } from '../http/session.js';
import { ChildrenService } from './children.service.js';
import { ClassesService } from './classes.service.js';
import { GuardiansService } from './guardians.service.js';
import { TeachingService } from './teaching.service.js';

@Controller()
export class EducationController {
  constructor(
    private readonly classes: ClassesService,
    private readonly children: ChildrenService,
    private readonly teaching: TeachingService,
    private readonly guardians: GuardiansService,
  ) {}

  @Endpoint(routes.introduceMyself)
  introduceMyself(
    @Cred() cred: Credential,
    @Input(routes.introduceMyself) { params }: InputOf<typeof routes.introduceMyself>,
  ) {
    return this.guardians.introduce(cred, params.slug);
  }
  @Endpoint(routes.myChildren)
  myChildren(@Cred() cred: Credential) {
    return this.guardians.children(cred);
  }
  @Endpoint(routes.myChild)
  myChild(
    @Cred() cred: Credential,
    @Input(routes.myChild) { params }: InputOf<typeof routes.myChild>,
  ) {
    return this.guardians.child(cred, params.childId);
  }
  @Endpoint(routes.myChildNotes)
  myChildNotes(
    @Cred() cred: Credential,
    @Input(routes.myChildNotes) { params, query }: InputOf<typeof routes.myChildNotes>,
  ) {
    return this.guardians.notes(cred, params.childId, query);
  }
  @Endpoint(routes.listClasses)
  listClasses(
    @Cred() cred: Credential,
    @Input(routes.listClasses) { params, query }: InputOf<typeof routes.listClasses>,
  ) {
    return this.classes.list(cred, params.mosqueId, query);
  }
  @Endpoint(routes.createClass)
  createClass(
    @Cred() cred: Credential,
    @Input(routes.createClass) { params, headers, body }: InputOf<typeof routes.createClass>,
  ) {
    return this.classes.create(cred, params.mosqueId, headers['idempotency-key'], body);
  }
  @Endpoint(routes.getClass)
  getClass(
    @Cred() cred: Credential,
    @Input(routes.getClass) { params }: InputOf<typeof routes.getClass>,
  ) {
    return this.classes.get(cred, params.mosqueId, params.classId);
  }
  @Endpoint(routes.changeClass)
  changeClass(
    @Cred() cred: Credential,
    @Input(routes.changeClass) { params, body }: InputOf<typeof routes.changeClass>,
  ) {
    return this.classes.change(cred, params.mosqueId, params.classId, body);
  }
  @Endpoint(routes.listClassLessons)
  listClassLessons(
    @Cred() cred: Credential,
    @Input(routes.listClassLessons) { params, query }: InputOf<typeof routes.listClassLessons>,
  ) {
    return this.classes.lessons(cred, params.mosqueId, params.classId, query);
  }
  @Endpoint(routes.cancelLesson)
  cancelLesson(
    @Cred() cred: Credential,
    @Input(routes.cancelLesson) { params }: InputOf<typeof routes.cancelLesson>,
  ) {
    return this.classes.cancelLesson(cred, params.mosqueId, params.lessonId);
  }
  @Endpoint(routes.listTeachers)
  listTeachers(
    @Cred() cred: Credential,
    @Input(routes.listTeachers) { params, query }: InputOf<typeof routes.listTeachers>,
  ) {
    return this.classes.teachers(cred, params.mosqueId, query);
  }
  @Endpoint(routes.assignTeacher)
  assignTeacher(
    @Cred() cred: Credential,
    @Input(routes.assignTeacher) { params, body }: InputOf<typeof routes.assignTeacher>,
  ) {
    return this.classes.assign(cred, params.mosqueId, params.classId, body);
  }
  @Endpoint(routes.endTeacher)
  endTeacher(
    @Cred() cred: Credential,
    @Input(routes.endTeacher) { params }: InputOf<typeof routes.endTeacher>,
  ) {
    return this.classes.endAssignment(cred, params.mosqueId, params.classId, params.assignmentId);
  }
  @Endpoint(routes.listClassChildren)
  listClassChildren(
    @Cred() cred: Credential,
    @Input(routes.listClassChildren) { params, query }: InputOf<typeof routes.listClassChildren>,
  ) {
    return this.children.ofClass(cred, params.mosqueId, params.classId, query);
  }
  @Endpoint(routes.addChild)
  addChild(
    @Cred() cred: Credential,
    @Input(routes.addChild) { params, headers, body }: InputOf<typeof routes.addChild>,
  ) {
    return this.children.add(
      cred,
      params.mosqueId,
      params.classId,
      headers['idempotency-key'],
      body,
    );
  }
  @Endpoint(routes.getChild)
  getChild(
    @Cred() cred: Credential,
    @Input(routes.getChild) { params }: InputOf<typeof routes.getChild>,
  ) {
    return this.children.get(cred, params.mosqueId, params.childId);
  }
  @Endpoint(routes.changeChild)
  changeChild(
    @Cred() cred: Credential,
    @Input(routes.changeChild) { params, body }: InputOf<typeof routes.changeChild>,
  ) {
    return this.children.change(cred, params.mosqueId, params.childId, body);
  }
  @Endpoint(routes.placeChild)
  placeChild(
    @Cred() cred: Credential,
    @Input(routes.placeChild) { params, body }: InputOf<typeof routes.placeChild>,
  ) {
    return this.children.place(cred, params.mosqueId, params.childId, body);
  }
  @Endpoint(routes.findIntroduction)
  findIntroduction(
    @Cred() cred: Credential,
    @Input(routes.findIntroduction) { params, body }: InputOf<typeof routes.findIntroduction>,
  ) {
    return this.children.introduced(cred, params.mosqueId, body.code);
  }
  @Endpoint(routes.addGuardian)
  addGuardian(
    @Cred() cred: Credential,
    @Input(routes.addGuardian) { params, body }: InputOf<typeof routes.addGuardian>,
  ) {
    return this.children.addGuardian(cred, params.mosqueId, params.childId, body);
  }
  @Endpoint(routes.renewGuardian)
  renewGuardian(
    @Cred() cred: Credential,
    @Input(routes.renewGuardian) { params, body }: InputOf<typeof routes.renewGuardian>,
  ) {
    return this.children.renewGuardian(cred, params.mosqueId, params.childId, params.linkId, body);
  }
  @Endpoint(routes.endGuardian)
  endGuardian(
    @Cred() cred: Credential,
    @Input(routes.endGuardian) { params }: InputOf<typeof routes.endGuardian>,
  ) {
    return this.children.endGuardian(cred, params.mosqueId, params.childId, params.linkId);
  }
  @Endpoint(routes.listChildNotes)
  listChildNotes(
    @Cred() cred: Credential,
    @Input(routes.listChildNotes) { params, query }: InputOf<typeof routes.listChildNotes>,
  ) {
    return this.children.notes(cred, params.mosqueId, params.childId, query);
  }
  @Endpoint(routes.withdrawNote)
  withdrawNote(
    @Cred() cred: Credential,
    @Input(routes.withdrawNote) { params }: InputOf<typeof routes.withdrawNote>,
  ) {
    return this.children.withdrawNote(cred, params.mosqueId, params.noteId);
  }
  @Endpoint(routes.listMyClasses)
  listMyClasses(
    @Cred() cred: Credential,
    @Input(routes.listMyClasses) { params, query }: InputOf<typeof routes.listMyClasses>,
  ) {
    return this.teaching.classes(cred, params.mosqueId, query);
  }
  @Endpoint(routes.listMyLessons)
  listMyLessons(
    @Cred() cred: Credential,
    @Input(routes.listMyLessons) { params, query }: InputOf<typeof routes.listMyLessons>,
  ) {
    return this.teaching.lessons(cred, params.mosqueId, params.classId, query);
  }
  @Endpoint(routes.getRegister)
  getRegister(
    @Cred() cred: Credential,
    @Input(routes.getRegister) { params }: InputOf<typeof routes.getRegister>,
  ) {
    return this.teaching.register(cred, params.mosqueId, params.lessonId);
  }
  @Endpoint(routes.saveRegister)
  saveRegister(
    @Cred() cred: Credential,
    @Input(routes.saveRegister) { params, body }: InputOf<typeof routes.saveRegister>,
  ) {
    return this.teaching.saveRegister(cred, params.mosqueId, params.lessonId, body);
  }
  @Endpoint(routes.getTaughtChild)
  getTaughtChild(
    @Cred() cred: Credential,
    @Input(routes.getTaughtChild) { params }: InputOf<typeof routes.getTaughtChild>,
  ) {
    return this.teaching.child(cred, params.mosqueId, params.classId, params.childId);
  }
  @Endpoint(routes.listTaughtNotes)
  listTaughtNotes(
    @Cred() cred: Credential,
    @Input(routes.listTaughtNotes) { params, query }: InputOf<typeof routes.listTaughtNotes>,
  ) {
    return this.teaching.notes(cred, params.mosqueId, params.classId, params.childId, query);
  }
  @Endpoint(routes.writeNote)
  writeNote(
    @Cred() cred: Credential,
    @Input(routes.writeNote) { params, headers, body }: InputOf<typeof routes.writeNote>,
  ) {
    return this.teaching.writeNote(cred, params.mosqueId, params, headers['idempotency-key'], body);
  }
  @Endpoint(routes.withdrawMyNote)
  withdrawMyNote(
    @Cred() cred: Credential,
    @Input(routes.withdrawMyNote) { params }: InputOf<typeof routes.withdrawMyNote>,
  ) {
    return this.teaching.withdrawNote(cred, params.mosqueId, params.noteId);
  }
}
